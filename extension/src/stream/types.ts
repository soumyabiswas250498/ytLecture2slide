export interface AdaptiveFormatItem {
  itag: number;
  url?: string;
  mimeType: string;
  bitrate?: number;
  averageBitrate?: number;
  width?: number;
  height?: number;
  lastModified?: string;
  contentLength?: string;
  quality?: string;
  qualityLabel?: string;
  approxDurationMs?: string;
  xtags?: string;
  audioQuality?: string;
  audioTrack?: { id?: string };
  drmFamilies?: unknown[];
}

export interface SabrSessionData {
  videoId: string;
  serverAbrStreamingUrl: string;
  videoPlaybackUstreamerConfig: string;
  poToken: string;
  clientName: number;
  clientVersion: string;
  formats: AdaptiveFormatItem[];
  durationSeconds?: number | null;
}

export interface SelectedVideoFormat {
  format: AdaptiveFormatItem;
  qualityLabel: string;
  ext: "mp4" | "webm";
  cleanMimeType: string;
  expectedBytes: number;
  exactBytes: number | null;
}
