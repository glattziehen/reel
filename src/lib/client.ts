// Types for what a project imports besides code. A script, not a module, so
// its declarations are global; a project's tsconfig.json loads them with
// "types": ["reel/client"].

// A CSS file is imported for its side effect.
declare module "*.css";

// An image, video or sound file imports as the URL the page loads it from;
// footage and sound take a media fragment after it (`${clip}#t=4`). These
// are the image and media types Vite treats as assets.
declare module "*.apng" {
  const url: string;
  export default url;
}
declare module "*.bmp" {
  const url: string;
  export default url;
}
declare module "*.png" {
  const url: string;
  export default url;
}
declare module "*.jpg" {
  const url: string;
  export default url;
}
declare module "*.jpeg" {
  const url: string;
  export default url;
}
declare module "*.jfif" {
  const url: string;
  export default url;
}
declare module "*.pjpeg" {
  const url: string;
  export default url;
}
declare module "*.pjp" {
  const url: string;
  export default url;
}
declare module "*.gif" {
  const url: string;
  export default url;
}
declare module "*.svg" {
  const url: string;
  export default url;
}
declare module "*.ico" {
  const url: string;
  export default url;
}
declare module "*.webp" {
  const url: string;
  export default url;
}
declare module "*.avif" {
  const url: string;
  export default url;
}
declare module "*.cur" {
  const url: string;
  export default url;
}
declare module "*.jxl" {
  const url: string;
  export default url;
}
declare module "*.mp4" {
  const url: string;
  export default url;
}
declare module "*.webm" {
  const url: string;
  export default url;
}
declare module "*.ogg" {
  const url: string;
  export default url;
}
declare module "*.mp3" {
  const url: string;
  export default url;
}
declare module "*.wav" {
  const url: string;
  export default url;
}
declare module "*.flac" {
  const url: string;
  export default url;
}
declare module "*.aac" {
  const url: string;
  export default url;
}
declare module "*.opus" {
  const url: string;
  export default url;
}
declare module "*.mov" {
  const url: string;
  export default url;
}
declare module "*.m4a" {
  const url: string;
  export default url;
}
