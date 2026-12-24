export const VERSION = '1.1.1';
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const formatBytes = (bytes = 0) => bytes < 1e6 ? `${(bytes / 1000).toFixed(bytes ? 1 : 0)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
export const resolution = (width, height) => `${width} × ${height} px · ${(width * height / 1e6).toFixed(1)} MP`;
export const extension = type => ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif'})[type] || 'img';
export const localDate = timestamp => new Date(timestamp).toLocaleString('ja-JP', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
export function fileName(photo, type, variant = 'original') {
  const d = new Date(photo.createdAt), pad = (n, digits = 2) => String(n).padStart(digits, '0');
  return `CLEAR_${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${pad(d.getMilliseconds(),3)}_${photo.id.slice(-6)}_${variant}.${extension(type)}`;
}
export function canvasBlob(canvas, type = 'image/jpeg', quality = .98) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('画像を作成できませんでした。空き容量を確認してください。')), type, quality));
}
export function errorMessage(error) {
  return ({NotAllowedError:'カメラの使用が許可されていません。Chromeのサイト設定からカメラを許可してください。',NotFoundError:'使えるカメラが見つかりませんでした。',NotReadableError:'カメラを使えません。他のカメラアプリを閉じてから試してください。',OverconstrainedError:'このカメラでは指定された画質を利用できません。',QuotaExceededError:'端末内の保存容量が足りません。画像ファイルとして保存してください。',AbortError:'操作を中止しました。'})[error?.name] || error?.message || '処理を完了できませんでした。';
}
export const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
export function defaultEdit(preset = 'natural') {
  return {rotation:0,crop:{x:0,y:0,w:1,h:1},brightness:0,contrast:preset === 'text' ? 16 : 0,sharpness:preset === 'text' ? 23 : 0};
}
export function hasEdits(edit) {
  return edit.rotation % 360 !== 0 || edit.crop.x !== 0 || edit.crop.y !== 0 || edit.crop.w !== 1 || edit.crop.h !== 1 || edit.brightness !== 0 || edit.contrast !== 0 || edit.sharpness !== 0;
}
