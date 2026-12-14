import { config } from './config';

interface Handlers {
  /** Runs inside the tap, so the browser allows the camera prompt. */
  onStart(): Promise<void>;
  onWipeAll(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export class UI {
  private note = element('p', 'note');

  constructor(root: HTMLElement, handlers: Handlers) {
    const mark = element('h1', 'wordmark', 'Misted');
    this.note.setAttribute('role', 'status');

    const bar = element('div', 'actions');
    const wipe = element('button', 'pill', 'Wipe all');
    const send = element('button', 'pill', 'Send');
    wipe.type = send.type = 'button';
    send.disabled = true; // next phase
    wipe.addEventListener('click', handlers.onWipeAll);
    bar.append(wipe, send);
    bar.inert = true;

    const intro = element('div', 'intro');
    const start = element('button', 'pill', config.ui.start);
    start.type = 'button';
    intro.append(element('p', 'intro-text', config.ui.intro), start);
    start.addEventListener('click', async () => {
      start.disabled = true;
      start.textContent = config.ui.starting;
      await handlers.onStart();
      intro.classList.add('is-gone');
      intro.inert = true;
      bar.classList.add('is-on');
      bar.inert = false;
    });

    root.append(mark, this.note, bar, intro);
  }

  showCameraOff(): void {
    this.note.textContent = config.ui.cameraOff;
  }
}
