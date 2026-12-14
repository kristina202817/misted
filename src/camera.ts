import { config } from './config';

/** The front camera as a <video>. Frames are only drawn on this page: never recorded, never sent. */
export class Camera {
  readonly video = document.createElement('video');

  constructor(private onLost: () => void) {
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.className = 'camera-feed';
    this.video.setAttribute('aria-hidden', 'true');
    // Phones pause the feed in the background; pick it up again on return.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.video.srcObject) void this.video.play().catch(() => {});
    });
  }

  /** Asks the running camera for the size currently in config. */
  applySize(): void {
    const track = (this.video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    const { width, height } = config.camera;
    void track?.applyConstraints({ facingMode: 'user', width, height }).catch(() => {});
  }

  /**
   * Must be called from a tap. Asks for camera and microphone in one go; either may be
   * missing or denied. The microphone track is handed over, see mic.ts.
   */
  async start(): Promise<{ camera: boolean; mic: MediaStreamTrack | null }> {
    const stream = await this.request();
    const mic = stream?.getAudioTracks()[0] ?? null;
    const picture = stream?.getVideoTracks()[0];
    if (!picture) return { camera: false, mic };
    try {
      picture.addEventListener('ended', () => {
        this.video.srcObject = null;
        this.onLost();
      });
      this.video.srcObject = new MediaStream([picture]);
      // Safari only decodes video that is part of the page.
      document.body.append(this.video);
      await this.video.play();
      return { camera: true, mic };
    } catch (error) {
      console.info('Camera unavailable:', error instanceof Error ? error.name : error);
      return { camera: false, mic };
    }
  }

  private async request(): Promise<MediaStream | null> {
    // mediaDevices doesn't exist at all on plain-http pages.
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const { width, height } = config.camera;
    const video = { facingMode: 'user', width, height };
    // Phone calls want breath filtered out. Here it's the point.
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let denied = false;
    // One refusal or missing device fails the whole request, so then ask for less.
    for (const wanted of [{ video, audio }, { video, audio: false }, { video: false, audio }]) {
      if (denied && !wanted.video) break; // they said no twice; don't ask a third time
      try {
        return await navigator.mediaDevices.getUserMedia(wanted);
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        denied = name === 'NotAllowedError';
        console.info('Not available:', Object.keys(wanted).filter((k) => wanted[k as 'audio']).join(' + '), name);
      }
    }
    return null;
  }
}
