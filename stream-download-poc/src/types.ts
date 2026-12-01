export type DownloadStatus =
  | "queued"
  | "resolving"
  | "downloading"
  | "completed"
  | "failed"
  | "cancelled";

export interface QueueItem {
  id: string;
  url: string;
  videoId: string;
  title: string;
  status: DownloadStatus;
  qualityLabel: string;
  mimeType: string;
  filename: string;
  bytesReceived: number;
  totalBytes: number;
  speedBps: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  elapsedMs: number;
  retries: number;
  downloadId: number | null;
  error: string | null;
}

export interface QueueState {
  items: QueueItem[];
  isRunning: boolean;
  activeItemId: string | null;
  activeTabId: number | null;
}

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
}

export interface SelectedVideoFormat {
  format: AdaptiveFormatItem;
  qualityLabel: string;
  ext: "mp4" | "webm";
  cleanMimeType: string;
  expectedBytes: number;
}

export type PopupMessage =
  | { type: "GET_STATE" }
  | { type: "START_QUEUE"; urlsText: string }
  | { type: "CANCEL_QUEUE" }
  | { type: "CLEAR_COMPLETED" }
  | { type: "GET_LOGS" }
  | { type: "CLEAR_LOGS" };

export type OffscreenCommand =
  | { type: "OFFSCREEN_CREATE_IFRAME"; videoId: string; watchUrl: string }
  | { type: "OFFSCREEN_REMOVE_IFRAME"; videoId: string }
  | {
      type: "OFFSCREEN_START_SABR";
      itemId: string;
      session: SabrSessionData;
      selected: SelectedVideoFormat;
    }
  | { type: "OFFSCREEN_CANCEL"; itemId: string }
  | { type: "OFFSCREEN_REVOKE_BLOB"; blobUrl: string };

export type OffscreenEvent =
  | {
      type: "OFFSCREEN_PROGRESS";
      itemId: string;
      bytesReceived: number;
      totalBytes: number;
      speedBps: number;
    }
  | {
      type: "OFFSCREEN_COMPLETE";
      itemId: string;
      blobUrl: string;
      bytesReceived: number;
      cleanMimeType: string;
    }
  | {
      type: "OFFSCREEN_ERROR";
      itemId: string;
      error: string;
      retryable: boolean;
    }
  | {
      type: "OFFSCREEN_LOG";
      tag: string;
      msg: string;
      data?: unknown;
    };
