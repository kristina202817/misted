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

  /** Must be called from a tap. Resolves to false if there is no camera or access is denied. */
  async start(): Promise<boolean> {
    // mediaDevices doesn't exist at all on plain-http pages.
    if (!navigator.mediaDevices?.getUserMedia) return false;
    try {
      const { width, height } = config.camera;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width, height },
        audio: false,
      });
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.video.srcObject = null;
        this.onLost();
      });
      this.video.srcObject = stream;
      // Safari only decodes video that is part of the page.
      document.body.append(this.video);
      await this.video.play();
      return true;
    } catch (error) {
      console.info('Camera unavailable:', error instanceof Error ? error.name : error);
      return false;
    }
  }
}
