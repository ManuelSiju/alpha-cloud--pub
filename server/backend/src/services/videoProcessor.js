'use strict';

const { probe } = require('../utils/ffmpeg');
const logger = require('../utils/logger');

function parseFraction(str) {
  if (!str || typeof str !== 'string') return null;
  const parts = str.split('/');
  if (parts.length !== 2) return null;
  const num = parseInt(parts[0], 10);
  const den = parseInt(parts[1], 10);
  if (!den || isNaN(num) || isNaN(den)) return null;
  return parseFloat((num / den).toFixed(3));
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function extractMetadata(videoPath) {
  const metadata = await probe(videoPath);
  const streams = metadata.streams || [];
  const format = metadata.format || {};
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  return {
    duration: toNumber(format.duration),
    size: toNumber(format.size),
    bitrate: toNumber(format.bit_rate),
    format: format.format_name,
    video: videoStream ? {
      codec: videoStream.codec_name,
      width: videoStream.width,
      height: videoStream.height,
      fps: parseFraction(videoStream.r_frame_rate),
    } : null,
    audio: audioStream ? {
      codec: audioStream.codec_name,
      sampleRate: toNumber(audioStream.sample_rate),
      channels: audioStream.channels,
    } : null,
  };
}

module.exports = { extractMetadata };
