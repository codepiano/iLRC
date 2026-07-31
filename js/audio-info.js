/**
 * 音频文件头解析模块
 *
 * 直接从容器/编码头中读取真实采样率、声道数、码率等参数，
 * 避免浏览器 decodeAudioData 重采样导致的失真（例如 WaveSurfer 默认用
 * 8000 Hz 的 AudioContext 解码，拿到任何文件的 sampleRate 都是 8000）。
 *
 * 支持：WAV / MP3（含 ID3v2、Xing-VBR）/ FLAC / OGG（Vorbis、Opus）/ M4A・MP4
 * 未知格式返回 null，由调用方自行回退。
 */

// ---------- 基础读取工具 ----------
function u8(dv, off) { return dv.getUint8(off); }
function u16be(dv, off) { return dv.getUint16(off, false); }
function u16le(dv, off) { return dv.getUint16(off, true); }
function u32be(dv, off) { return dv.getUint32(off, false); }
function u32le(dv, off) { return dv.getUint32(off, true); }
function u64beNum(dv, off) { return Number(dv.getBigUint64(off, false)); }
function ascii(dv, off, len) {
  let s = '';
  for (let i = 0; i < len && off + i < dv.byteLength; i++) s += String.fromCharCode(u8(dv, off + i));
  return s;
}

// ---------- MP3 编码参数表 ----------
const MPEG_VERSION = { 0: '2.5', 2: '2', 3: '1' }; // 01 为保留
// 码率表（kbps），键为 `${version}_${layer}`
const MP3_BITRATE = {
  '1_1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // MPEG1 Layer I
  '1_2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],    // MPEG1 Layer II
  '1_3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],     // MPEG1 Layer III
  '2_1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],    // MPEG2/2.5 Layer I
  '2_2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],         // MPEG2/2.5 Layer II
  '2_3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],         // MPEG2/2.5 Layer III
};
const MP3_SAMPLE_RATE = {
  '1': [44100, 48000, 32000],
  '2': [22050, 24000, 16000],
  '2.5': [11025, 12000, 8000],
};
const LAYER_BITS = { 1: 3, 2: 2, 3: 1 }; // 01=Layer III, 10=Layer II, 11=Layer I

// 每帧样本数：Layer I=384，Layer II=1152，Layer III：MPEG1=1152、MPEG2/2.5=576
function samplesPerFrame(ver, layer) {
  if (layer === 1) return 384;
  if (layer === 2) return 1152;
  return ver === '1' ? 1152 : 576;
}

// 解析 Xing/Info 头（VBR/ABR 标签），返回 { frames, bytes, durationSec }
// tagOff 指向 'Xing'/'Info' 字符串起始处
function parseXingInfo(dv, tagOff, spf, sampleRate) {
  if (tagOff + 8 > dv.byteLength) return null;
  const flags = u32be(dv, tagOff + 4);
  let p = tagOff + 8;
  let frames = null;
  let bytes = null;
  if (flags & 0x01) { // frames 字段存在
    if (p + 4 > dv.byteLength) return null;
    frames = u32be(dv, p); p += 4;
  }
  if (flags & 0x02) { // bytes 字段存在
    if (p + 4 > dv.byteLength) return null;
    bytes = u32be(dv, p);
  }
  let durationSec = null;
  if (frames && spf && sampleRate) durationSec = (frames * spf) / sampleRate;
  return { frames, bytes, durationSec };
}

function parseMp3(dv) {
  let off = 0;
  if (ascii(dv, 0, 3) === 'ID3') {
    // ID3v2: 10 字节头 + 4 字节 syncsafe 大小；footer 标志 0x10 再 +10
    const size = ((u8(dv, 6) & 0x7f) << 21) | ((u8(dv, 7) & 0x7f) << 14) |
                 ((u8(dv, 8) & 0x7f) << 7) | (u8(dv, 9) & 0x7f);
    off = 10 + size + ((u8(dv, 5) & 0x10) ? 10 : 0);
  }
  // 扫描帧同步 0xFF Ex（同时校验版本/层/码率/采样率索引合法性）
  const scanLimit = Math.min(dv.byteLength, off + 4 * 1024 * 1024);
  let found = null;
  for (let i = off; i + 3 < scanLimit; i++) {
    if (u8(dv, i) !== 0xff || (u8(dv, i + 1) & 0xe0) !== 0xe0) continue;
    const ver = MPEG_VERSION[(u8(dv, i + 1) >> 3) & 0x03];
    const layer = LAYER_BITS[(u8(dv, i + 1) >> 1) & 0x03];
    if (!ver || !layer) continue;
    const brIdx = (u8(dv, i + 2) >> 4) & 0x0f;
    const srIdx = (u8(dv, i + 2) >> 2) & 0x03;
    if (brIdx === 15 || srIdx === 3) continue;
    const sampleRate = MP3_SAMPLE_RATE[ver][srIdx];
    if (!sampleRate) continue;
    found = { off: i, ver, layer, brIdx, sampleRate, mono: (u8(dv, i + 3) >> 6) === 3 };
    break;
  }
  if (!found) return null;

  // 帧头后探测 Xing / Info / VBRI 标记。
  // 注意：'Info' 既出现在 LAME 的 CBR 文件里，也出现在 FFmpeg 的 VBR 文件里，
  // 不能仅凭标记名判断 CBR/VBR —— 有标记就解析其中的 frames/bytes 字段，
  // 用 字节数×8÷时长 得到真实平均码率（CBR 算出来也等于第一帧码率）。
  const spf = samplesPerFrame(found.ver, found.layer);
  const probeEnd = Math.min(found.off + 4 + 128, dv.byteLength);
  let tag = null; // { bitrateKbps, durationSec }；null = 无 VBR 标记
  for (let i = found.off + 4; i + 4 <= probeEnd; i++) {
    const t = ascii(dv, i, 4);
    if (t === 'Xing' || t === 'Info') {
      const x = parseXingInfo(dv, i, spf, found.sampleRate);
      if (x && x.bytes && x.durationSec) {
        tag = { bitrateKbps: Math.round((x.bytes * 8) / x.durationSec / 1000), durationSec: x.durationSec };
      } else {
        tag = { bitrateKbps: null, durationSec: x ? x.durationSec : null };
      }
      break;
    }
    if (t === 'VBRI') {
      // VBRI：'VBRI'(4) + version(2) + delay(2) + quality(2) + bytes(4) + frames(4)
      if (i + 22 <= dv.byteLength) {
        const bytes = u32be(dv, i + 14);
        const frames = u32be(dv, i + 18);
        if (frames && bytes && found.sampleRate) {
          const dur = (frames * spf) / found.sampleRate;
          tag = { bitrateKbps: Math.round((bytes * 8) / dur / 1000), durationSec: dur };
        } else {
          tag = { bitrateKbps: null, durationSec: null };
        }
      }
      break;
    }
  }

  return {
    format: 'mp3',
    sampleRate: found.sampleRate,
    channels: found.mono ? 1 : 2,
    bitrateKbps: tag ? tag.bitrateKbps : (MP3_BITRATE[`${found.ver}_${found.layer}`][found.brIdx] || null),
    durationSec: tag ? tag.durationSec : null,
  };
}

// ---------- WAV ----------
function parseWav(dv) {
  const end = Math.min(dv.byteLength, 12 + 4096);
  let off = 12;
  while (off + 8 <= end) {
    const id = ascii(dv, off, 4);
    const size = u32le(dv, off + 4);
    if (id === 'fmt ') {
      const audioFormat = u16le(dv, off + 8);
      if (audioFormat !== 1 && audioFormat !== 0xfffe) return null; // 仅 PCM / WAVE_FORMAT_EXTENSIBLE
      const channels = u16le(dv, off + 8 + 2);
      const sampleRate = u32le(dv, off + 8 + 4);
      const byteRate = u32le(dv, off + 8 + 8);
      if (!sampleRate || !channels) return null;
      return {
        format: 'wav',
        sampleRate,
        channels,
        bitrateKbps: byteRate ? Math.round((byteRate * 8) / 1000) : null,
        durationSec: null,
      };
    }
    if (size === 0) break;
    off += 8 + size + (size & 1); // chunk 按 2 字节对齐
  }
  return null;
}

// ---------- FLAC ----------
function parseFlac(dv) {
  let off = 4;
  for (let i = 0; i < 64; i++) {
    if (off + 4 > dv.byteLength) break;
    const header = u8(dv, off);
    const type = header & 0x7f;
    const len = (u8(dv, off + 1) << 16) | (u8(dv, off + 2) << 8) | u8(dv, off + 3);
    const data = off + 4;
    if (type === 0 && len >= 34 && data + 18 <= dv.byteLength) {
      // STREAMINFO：前 10 字节为 min/max blocksize、min/max framesize，之后 8 字节打包参数
      const b0 = u8(dv, data + 10), b1 = u8(dv, data + 11), b2 = u8(dv, data + 12),
            b3 = u8(dv, data + 13), b4 = u8(dv, data + 14), b5 = u8(dv, data + 15),
            b6 = u8(dv, data + 16), b7 = u8(dv, data + 17);
      const sampleRate = (b0 << 12) | (b1 << 4) | (b2 >> 4);
      const channels = ((b2 >> 1) & 0x07) + 1;
      const totalSamples = (b3 & 0x0f) * 4294967296 + b4 * 16777216 + b5 * 65536 + b6 * 256 + b7;
      return {
        format: 'flac',
        sampleRate,
        channels,
        bitrateKbps: null, // FLAC 无编码码率字段，由调用方按大小/时长取平均
        durationSec: sampleRate ? totalSamples / sampleRate : null,
      };
    }
    if (header & 0x80) break; // last-metadata-block
    off = data + len;
  }
  return null;
}

// ---------- OGG（Vorbis / Opus）----------
function parseOgg(dv) {
  if (dv.byteLength < 28) return null;
  const segCount = u8(dv, 26);
  const payloadStart = 27 + segCount;
  if (payloadStart >= dv.byteLength) return null;
  // 第一个包的长度 = 连续 lacing 之和（遇到 <255 的字节结束）
  let packetLen = 0;
  for (let k = 0; k < segCount; k++) {
    const l = u8(dv, 27 + k);
    packetLen += l;
    if (l < 255) break;
  }
  if (payloadStart + packetLen > dv.byteLength) return null;

  if (packetLen >= 30 && u8(dv, payloadStart) === 1 && ascii(dv, payloadStart + 1, 6) === 'vorbis') {
    const channels = u8(dv, payloadStart + 11);
    const sampleRate = u32le(dv, payloadStart + 12);
    const nominal = u32le(dv, payloadStart + 20); // 标称码率，可为 0
    return {
      format: 'ogg',
      sampleRate,
      channels,
      bitrateKbps: nominal > 0 ? Math.round(nominal / 1000) : null,
      durationSec: null,
    };
  }
  if (packetLen >= 19 && ascii(dv, payloadStart, 8) === 'OpusHead') {
    return {
      format: 'ogg',
      sampleRate: u32le(dv, payloadStart + 12), // 输入采样率提示，通常为 48000
      channels: u8(dv, payloadStart + 9),
      bitrateKbps: null,
      durationSec: null,
    };
  }
  return null;
}

// ---------- M4A / MP4 ----------
// 在 [start, end) 内查找指定类型的子 atom，返回其内容区间
function findAtom(dv, start, end, type) {
  let off = start;
  while (off + 8 <= end) {
    let size = u32be(dv, off);
    const t = ascii(dv, off + 4, 4);
    let hdr = 8;
    if (size === 1) { size = u64beNum(dv, off + 8); hdr = 16; }
    else if (size === 0) size = end - off;
    if (size < hdr) return null;
    const childStart = off + hdr;
    const childEnd = Math.min(off + size, end);
    if (t === type) return { start: childStart, end: childEnd };
    off = childEnd;
  }
  return null;
}

// MP4 varlen（ES 描述符长度）
function readVarlen(dv, pos, end) {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (pos >= end) return null;
    const b = u8(dv, pos);
    pos += 1;
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return { value, next: pos };
  }
  return null;
}

function parseMdhd(dv, box) {
  const c = box.start; // version(1) + flags(3) 从这里开始
  const ver = u8(dv, c);
  if (ver === 0) {
    if (c + 20 > box.end) return null;
    return { timescale: u32be(dv, c + 12), duration: u32be(dv, c + 16) };
  }
  if (ver === 1) {
    if (c + 32 > box.end) return null;
    return { timescale: u32be(dv, c + 20), duration: u64beNum(dv, c + 24) };
  }
  return null;
}

function parseEsdsBitrate(dv, box) {
  let pos = box.start + 4; // 跳过 version/flags
  if (pos + 1 > box.end || u8(dv, pos) !== 0x03) return null; // ES_Descriptor
  pos += 1;
  const r1 = readVarlen(dv, pos, box.end);
  if (!r1) return null;
  pos = r1.next + 3; // ES_ID(2) + flags(1)
  if (pos + 1 > box.end || u8(dv, pos) !== 0x04) return null; // DecoderConfigDescriptor
  pos += 1;
  const r2 = readVarlen(dv, pos, box.end);
  if (!r2) return null;
  pos = r2.next + 1 + 1 + 3; // objectType(1) + streamType(1) + bufferSize(3)
  if (pos + 8 > box.end) return null;
  const maxBitrate = u32be(dv, pos);
  const avgBitrate = u32be(dv, pos + 4);
  return { maxBitrate, avgBitrate };
}

function parseM4a(dv) {
  const end = dv.byteLength;
  const moov = findAtom(dv, 0, end, 'moov');
  if (!moov) return null;
  const trak = findAtom(dv, moov.start, moov.end, 'trak');
  if (!trak) return null;
  const mdia = findAtom(dv, trak.start, trak.end, 'mdia');
  if (!mdia) return null;

  let sampleRate = null;
  let durationSec = null;
  const mdhd = findAtom(dv, mdia.start, mdia.end, 'mdhd');
  if (mdhd) {
    const m = parseMdhd(dv, mdhd);
    if (m && m.timescale) {
      sampleRate = m.timescale;
      durationSec = m.duration / m.timescale;
    }
  }

  let bitrateKbps = null;
  let channels = null;
  const minf = findAtom(dv, mdia.start, mdia.end, 'minf');
  const stbl = minf && findAtom(dv, minf.start, minf.end, 'stbl');
  const stsd = stbl && findAtom(dv, stbl.start, stbl.end, 'stsd');
  if (stsd && stsd.start + 8 <= stsd.end) {
    const entryCount = u32be(dv, stsd.start + 4);
    let p = stsd.start + 8;
    for (let i = 0; i < entryCount && p + 8 <= stsd.end; i++) {
      const size = u32be(dv, p);
      const type = ascii(dv, p + 4, 4);
      const seStart = p + 8;
      const seEnd = Math.min(p + size, stsd.end);
      if ((type === 'mp4a' || type === 'enca' || type === 'alac') && seStart + 20 <= seEnd) {
        channels = u16be(dv, seStart + 16); // AudioSampleEntry.channelcount
        const esds = findAtom(dv, seStart, seEnd, 'esds');
        if (esds) {
          const br = parseEsdsBitrate(dv, esds);
          if (br) {
            if (br.avgBitrate > 0) bitrateKbps = Math.round(br.avgBitrate / 1000);
            else if (br.maxBitrate > 0) bitrateKbps = Math.round(br.maxBitrate / 1000);
          }
        }
        break;
      }
      p = seEnd;
    }
  }

  return {
    format: 'm4a',
    sampleRate,
    channels,
    bitrateKbps,
    durationSec,
  };
}

// ---------- 入口 ----------
/**
 * 解析音频文件头部，返回 { format, sampleRate, channels, bitrateKbps, durationSec }
 * 未知格式返回 null。
 * @param {ArrayBuffer} arrayBuffer 文件开头若干字节（建议至少 1MB，MP4 建议 8MB）
 */
export function parseAudioInfo(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return null;
  const dv = new DataView(arrayBuffer);
  const head4 = ascii(dv, 0, 4);

  if (head4 === 'RIFF' && ascii(dv, 8, 4) === 'WAVE') return parseWav(dv);
  if (head4 === 'fLaC') return parseFlac(dv);
  if (head4 === 'OggS') return parseOgg(dv);
  // MP4 顶层第一个 atom 通常是 ftyp（在偏移 4），也可能直接是 moov 等
  if (ascii(dv, 4, 4) === 'ftyp' || head4 === 'moov' || head4 === 'mdat' || head4 === 'free' || head4 === 'wide') {
    return parseM4a(dv);
  }
  if (ascii(dv, 0, 3) === 'ID3' || (u8(dv, 0) === 0xff && (u8(dv, 1) & 0xe0) === 0xe0)) return parseMp3(dv);
  return null;
}
