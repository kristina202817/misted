import { copyText } from './clipboard';
import { config } from './config';

/** write: a fogged mirror to draw on · read: someone's hidden note · lost: a damaged link */
export type Mode = 'write' | 'read' | 'lost';

interface Handlers {
  /** Runs inside the tap, so the browser allows the camera prompt. */
  onStart(): Promise<void>;
  onWipeAll(): void;
  onSend(): void;
  onWriteAnother(): void;
  onBreathe(holding: boolean): void;
  onReply(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function button(className: string, text: string, label: string, onClick?: () => void): HTMLButtonElement {
  const el = element('button', className, text);
  el.type = 'button';
  el.setAttribute('aria-label', label);
  if (onClick) el.addEventListener('click', onClick);
  return el;
}

/** Hidden parts are inert too, so nothing invisible can be tapped or tabbed to. */
function show(el: HTMLElement, on: boolean): void {
  el.classList.toggle('is-on', on);
  el.inert = !on;
}

export class UI {
  private note = element('p', 'note');
  private message = element('p', 'message');
  private bar = element('div', 'actions fades');
  private reader = element('div', 'reader fades');
  private sheet = element('section', 'sheet');
  private send: HTMLButtonElement;
  private copy: HTMLButtonElement;
  private share: HTMLButtonElement;
  private breathe: HTMLButtonElement;
  private off = { camera: '', mic: '' };
  private air = 0;
  private link = '';
  private timers = new Map<HTMLElement, number>();

  constructor(root: HTMLElement, mode: Mode, private handlers: Handlers) {
    const { ui, labels } = config;
    const mark = element('h1', 'wordmark', 'Misted');
    this.note.setAttribute('role', 'status');
    this.message.setAttribute('role', 'status');

    this.send = button('pill', ui.send, labels.send, handlers.onSend);
    this.send.disabled = true;
    this.bar.append(button('pill', ui.wipeAll, labels.wipeAll, handlers.onWipeAll), this.send);

    this.breathe = this.breatheButton();
    this.reader.append(element('p', 'hint', ui.breatheHint), this.breathe, button('pill', ui.reply, labels.reply, handlers.onReply));

    this.copy = button('pill', ui.copyLink, labels.copyLink, () => void this.copyLink(this.copy, ui.copyLink, labels.copyLink));
    this.share = button('pill', ui.share, labels.share, () => void this.shareLink());
    const row = element('div', 'sheet-row');
    row.append(this.copy, this.share);
    const title = element('p', 'sheet-title', ui.hidden);
    title.tabIndex = -1;
    this.sheet.append(title, row, button('text-button', ui.writeAnother, labels.writeAnother, handlers.onWriteAnother));
    this.sheet.setAttribute('aria-label', ui.hidden);

    root.append(mark, this.note, this.message, this.bar, this.reader, this.sheet, this.intro(mode), ...this.about());
    for (const el of [this.bar, this.reader, this.sheet]) show(el, false);
  }

  setCanSend(can: boolean): void { this.send.disabled = !can; }

  /** A quiet line above the buttons that goes away by itself. */
  say(text: string): void {
    this.message.textContent = text;
    this.message.classList.add('is-on');
    this.later(this.message, 4000, () => this.message.classList.remove('is-on'));
  }

  showWriting(on = true): void {
    this.message.classList.remove('is-on');
    show(this.reader, false);
    show(this.sheet, false);
    show(this.bar, on);
  }

  showSheet(link: string): void {
    this.link = link;
    show(this.sheet, true);
    this.sheet.querySelector<HTMLElement>('.sheet-title')!.focus({ preventScroll: true });
  }

  /** The hint is only useful while the glass is clear. */
  showHint(on: boolean): void { this.reader.classList.toggle('is-steamed', !on); }

  /** The button swells with the breath the microphone hears. */
  pulse(air: number): void {
    const next = Math.round(air * 50) / 50;
    if (next === this.air) return;
    this.air = next;
    this.breathe.style.setProperty('--air', String(next));
  }

  showCameraOff(): void {
    this.off.camera = config.ui.cameraOff;
    this.showOff();
  }

  /** reading: there's a button to hold instead. */
  showMicOff(reading: boolean): void {
    this.off.mic = reading ? config.ui.micOffReading : config.ui.micOff;
    this.showOff();
  }

  private showOff(): void {
    this.note.textContent = [this.off.camera, this.off.mic].filter(Boolean).join('\n');
  }

  private intro(mode: Mode): HTMLElement {
    const { ui, labels } = config;
    const intro = element('div', 'intro');
    const text = { write: ui.intro, read: ui.introNote, lost: ui.introLost }[mode];
    const start = mode === 'lost'
      ? button('pill', ui.writeOwn, labels.writeOwn)
      : button('pill', ui.start, labels.start);
    intro.append(element('p', 'intro-text', text), start);
    start.addEventListener('click', async () => {
      start.disabled = true;
      start.textContent = ui.starting;
      start.setAttribute('aria-label', ui.starting);
      await this.handlers.onStart();
      intro.classList.add('is-gone');
      intro.inert = true;
      show(mode === 'read' ? this.reader : this.bar, true);
    });
    return intro;
  }

  /** The "i" button and the sheet it opens. */
  private about(): HTMLElement[] {
    const { ui, labels } = config;
    const sheet = element('dialog', 'sheet about');
    sheet.setAttribute('aria-label', labels.about);
    const credit = element('p', 'about-small', `${ui.madeBy} `);
    const author = element('a', 'about-link', ui.author);
    if (ui.portfolio) {
      author.href = ui.portfolio;
      author.target = '_blank';
      author.rel = 'noopener';
    }
    credit.append(author);
    sheet.append(
      element('p', 'sheet-title', ui.about),
      element('p', 'about-small', ui.privacy),
      element('p', 'about-small', ui.storage),
      credit,
      button('pill', ui.close, ui.close, () => sheet.close()),
    );
    // Only the dimmed area around the sheet reports the dialog itself as the target.
    sheet.addEventListener('click', (e) => {
      const box = sheet.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
      if (e.target === sheet && !inside) sheet.close();
    });
    const open = button('info', 'i', labels.about, () => sheet.showModal());
    open.setAttribute('aria-haspopup', 'dialog');
    return [open, sheet];
  }

  private breatheButton(): HTMLButtonElement {
    const el = button('breathe', config.ui.breathe, config.labels.breathe);
    const set = (holding: boolean) => {
      if (el.classList.contains('is-held') === holding) return;
      el.classList.toggle('is-held', holding);
      this.handlers.onBreathe(holding);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId); // a thumb may slide off without letting go
      set(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
      el.addEventListener(type, () => set(false));
    }
    window.addEventListener('blur', () => set(false));
    // iOS would otherwise start selecting text or show a magnifier on a long press.
    el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    el.addEventListener('keydown', (e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      set(true);
    });
    el.addEventListener('keyup', () => set(false));
    return el;
  }

  private async copyLink(on: HTMLButtonElement, text: string, label: string): Promise<void> {
    const result = (await copyText(this.link)) ? config.ui.copied : config.ui.copyFailed;
    on.textContent = result;
    on.setAttribute('aria-label', result);
    this.later(on, 1800, () => {
      on.textContent = text;
      on.setAttribute('aria-label', label);
    });
  }

  private async shareLink(): Promise<void> {
    if (navigator.share) {
      try {
        await navigator.share({ title: config.ui.shareTitle, url: this.link });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return; // closed the menu
      }
    }
    await this.copyLink(this.share, config.ui.share, config.labels.share);
  }

  private later(key: HTMLElement, ms: number, run: () => void): void {
    clearTimeout(this.timers.get(key));
    this.timers.set(key, window.setTimeout(run, ms));
  }
}
