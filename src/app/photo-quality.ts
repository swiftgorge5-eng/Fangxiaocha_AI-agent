export type PhotoQualityLevel = "pass" | "remind" | "reject";
export type PhotoQualityReason = "black" | "invalid_size" | "blurred" | "low_detail";

export interface PhotoQualityAssessment {
  level: PhotoQualityLevel;
  reason: PhotoQualityReason | null;
  message: string;
}

export const PHOTO_QUALITY_MESSAGES = {
  black: "画面接近全黑，请补光或检查镜头后重拍。",
  invalidSize: "照片尺寸异常或过窄，请重新选择完整照片。",
  blurred: "画面模糊，缺少可辨认的细节，请对焦后重拍。",
  lowDetail: "照片细节较少，可能影响分析准确性。如果这是墙面、污渍等局部特写，可以继续使用。",
} as const;

const MAX_SAMPLE_SIDE = 320;
const MIN_SIDE = 16;
const MAX_ASPECT = 12;
const DARK_MEAN = 70;
const LOW_CONTRAST_RANGE = 56;
const EDGE_THRESHOLD = 16;
const EDGE_RATIO = 0.006;
const EDGE_FLOOR = 8;

function assessment(level: PhotoQualityLevel, reason: PhotoQualityReason | null, message: string): PhotoQualityAssessment {
  return { level, reason, message };
}

function reject(reason: PhotoQualityReason, message: string): PhotoQualityAssessment {
  return assessment("reject", reason, message);
}

/** 5x5 高斯平滑，压制噪点同时保留成片边缘。 */
function blur5(src: Float32Array, width: number, height: number): Float32Array {
  const kernel = [1, 4, 6, 4, 1];
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let weight = 0;
      for (let d = -2; d <= 2; d++) {
        const xx = x + d < 0 ? 0 : x + d >= width ? width - 1 : x + d;
        sum += src[y * width + xx] * kernel[d + 2];
        weight += kernel[d + 2];
      }
      tmp[y * width + x] = sum / weight;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let weight = 0;
      for (let d = -2; d <= 2; d++) {
        const yy = y + d < 0 ? 0 : y + d >= height ? height - 1 : y + d;
        sum += tmp[yy * width + x] * kernel[d + 2];
        weight += kernel[d + 2];
      }
      out[y * width + x] = sum / weight;
    }
  }
  return out;
}

function percentile(histogram: Uint32Array, total: number, ratio: number): number {
  const target = ratio * (total - 1);
  let accumulated = 0;
  for (let value = 0; value < 256; value++) {
    accumulated += histogram[value];
    if (accumulated > target) return value;
  }
  return 255;
}

/**
 * 三级照片质量判断：
 * - reject：纯黑、异常尺寸、高对比但缺乏连续边缘的明确失焦。
 * - remind：暗光、低对比、低纹理或无法可靠区分失焦与低纹理的照片。
 * - pass：正常可辨认细节的房源照片。
 */
export function qualityIssue(pixels: Uint8ClampedArray, width: number, height: number): PhotoQualityAssessment {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return reject("invalid_size", PHOTO_QUALITY_MESSAGES.invalidSize);
  }
  if (width < MIN_SIDE || height < MIN_SIDE || Math.max(width, height) / Math.min(width, height) > MAX_ASPECT) {
    return reject("invalid_size", PHOTO_QUALITY_MESSAGES.invalidSize);
  }

  const total = width * height;
  const gray = new Float32Array(total);
  const histogram = new Uint32Array(256);
  let visible = 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const lum = (77 * pixels[p] + 150 * pixels[p + 1] + 29 * pixels[p + 2]) / 256;
    gray[i] = lum;
    sum += lum;
    if (lum > 12) visible++;
    const bin = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
    histogram[bin]++;
  }
  if (visible < total * 0.001) {
    return reject("black", PHOTO_QUALITY_MESSAGES.black);
  }

  const mean = sum / total;
  const contrastRange = percentile(histogram, total, 0.95) - percentile(histogram, total, 0.05);
  if (mean < DARK_MEAN || contrastRange < LOW_CONTRAST_RANGE) {
    return assessment("remind", "low_detail", PHOTO_QUALITY_MESSAGES.lowDetail);
  }

  const smooth = blur5(gray, width, height);
  const strong = new Uint8Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = (smooth[i + 1] - smooth[i - 1]) / 2;
      const gy = (smooth[i + width] - smooth[i - width]) / 2;
      if (Math.hypot(gx, gy) >= EDGE_THRESHOLD) strong[i] = 1;
    }
  }
  let continuous = 0;
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      if (!strong[i]) continue;
      let neighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          neighbors += strong[i + dy * width + dx];
        }
      }
      if (neighbors >= 2) continuous++;
    }
  }
  const area = (width - 2) * (height - 2);
  if (continuous < Math.max(EDGE_FLOOR, area * EDGE_RATIO)) {
    return reject("blurred", PHOTO_QUALITY_MESSAGES.blurred);
  }
  return assessment("pass", null, "");
}

export function checkPhoto(canvas: HTMLCanvasElement): PhotoQualityAssessment {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
    return reject("invalid_size", PHOTO_QUALITY_MESSAGES.invalidSize);
  }
  const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(canvas.width, canvas.height));
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const sample = document.createElement("canvas");
  sample.width = width;
  sample.height = height;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("无法读取照片");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  return qualityIssue(image.data, width, height);
}
