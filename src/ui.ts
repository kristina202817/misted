import { config } from './config';

export class UI {
  private hint: HTMLParagraphElement;

  constructor(root: HTMLElement, handlers: { onWipeAll(): void }) {
    const mark = document.createElement('h1');
    mark.className = 'wordmark';
    mark.textContent = 'Misted';

    this.hint = document.createElement('p');
    this.hint.className = 'hint';
    this.hint.textContent = config.ui.hint;
    this.hint.style.transitionDuration = `${config.ui.hintFadeSeconds}s`;

    const wipe = document.createElement('button');
    wipe.type = 'button';
    wipe.textContent = 'Wipe all';
    wipe.addEventListener('click', handlers.onWipeAll);

    const send = document.createElement('button');
    send.type = 'button';
    send.textContent = 'Send';
    send.disabled = true; // next phase

    const bar = document.createElement('div');
    bar.className = 'actions';
    bar.append(wipe, send);
    root.append(mark, this.hint, bar);
  }

  hideHint(): void {
    this.hint.classList.add('is-gone');
    this.hint.setAttribute('aria-hidden', 'true');
  }
}
