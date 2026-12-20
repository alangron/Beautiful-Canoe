/**
 * Estimate a track's tempo from its 30-second Deezer preview.
 *
 * Last resort for tracks where neither Deezer nor GetSongBPM has a tempo.
 * Method: spectral-flux onset envelope, then autocorrelation over 60–200 bpm
 * weighted towards ~120 bpm (as librosa does) so we rarely land on half or
 * double time.
 */
import { MPEGDecoder } from "mpg123-decoder";

type Fetch = typeof fetch;

const N = 1024;

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Tempo in bpm from mono samples, or 0 when there's no clear pulse. */
export function estimateTempo(samples: Float32Array, sampleRate: number): number {
  const hop = Math.round(sampleRate / 100); // ~100 frames a second
  const fps = sampleRate / hop;
  const frames = Math.floor((samples.length - N) / hop);
  if (frames < fps * 8) return 0;
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const bins = N / 2;
  let prev = new Float64Array(bins);
  const env = new Float64Array(frames);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    for (let i = 0; i < N; i++) { re[i] = samples[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const cur = new Float64Array(bins);
    let flux = 0;
    for (let k = 1; k < bins; k++) {
      cur[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = cur[k] - prev[k];
      if (d > 0) flux += d;
    }
    env[f] = flux;
    prev = cur;
  }
  // remove the slow trend so only onsets remain
  const w = Math.round(fps); // 1 s
  const on = new Float64Array(frames);
  let sum = 0;
  for (let i = 0; i < frames; i++) {
    sum += env[i];
    if (i >= w) sum -= env[i - w];
    const mean = sum / Math.min(i + 1, w);
    on[i] = Math.max(0, env[i] - mean);
  }
  const minLag = Math.floor((60 * fps) / 200), maxLag = Math.ceil((60 * fps) / 60);
  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = lag; i < frames; i++) s += on[i] * on[i - lag];
    ac[lag] = s / (frames - lag);
  }
  let best = 0, bestScore = -Infinity, total = 0, count = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.log2(bpm / 120) ** 2); // one-octave spread around 120
    const score = ac[lag] * prior;
    total += ac[lag]; count++;
    if (score > bestScore) { bestScore = score; best = lag; }
  }
  if (!best || ac[best] <= (total / count) * 1.1) return 0;
  // parabolic refinement between neighbouring lags
  const a = ac[best - 1], b = ac[best], c = ac[best + 1];
  const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  return Math.round((60 * fps) / (best + shift));
}

let decoder: MPEGDecoder | null = null;

async function decode(bytes: Uint8Array) {
  if (!decoder) { decoder = new MPEGDecoder(); await decoder.ready; }
  else await decoder.reset();
  const { channelData, sampleRate } = decoder.decode(bytes);
  const len = channelData[0]?.length ?? 0;
  const mono = new Float32Array(len);
  for (const ch of channelData) for (let i = 0; i < len; i++) mono[i] += ch[i] / channelData.length;
  return { mono, sampleRate };
}

/** Tempo from a Deezer preview URL, 0 when it can't be measured. Throws on network failure. */
export async function previewTempo(url: string, f: Fetch = fetch): Promise<number> {
  if (!url) return 0;
  const res = await f(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`preview HTTP ${res.status}`);
  const { mono, sampleRate } = await decode(new Uint8Array(await res.arrayBuffer()));
  return estimateTempo(mono, sampleRate);
}
