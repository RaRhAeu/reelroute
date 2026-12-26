import { t } from '../i18n';
import { h, setHidden } from './dom';
import { icon } from './icons';

const SUPPORT_URL = 'https://ko-fi.com/T6Y12D43KZ';
const SUPPORT_CUP_URL = 'https://storage.ko-fi.com/cdn/cup-border.png';

export interface SupportPrompt {
  el: HTMLDialogElement;
  open(): void;
}

function supportLink(): HTMLAnchorElement {
  return h(
    'a',
    { class: 'rr-support__button', attrs: { href: SUPPORT_URL, target: '_blank', rel: 'noopener noreferrer' } },
    h('img', { class: 'rr-support__cup', attrs: { src: SUPPORT_CUP_URL, alt: '', width: '22', height: '15' } }),
    h('span', { text: t.support.button }),
  );
}

export function createSupport(): HTMLElement {
  const body = h('div', { class: 'rr-support__body', attrs: { id: 'rr-support-body' } }, h('p', { class: 'rr-support__text', text: t.support.text }), supportLink());
  const toggle = h('button', { class: 'rr-support__toggle', attrs: { type: 'button', 'aria-controls': 'rr-support-body' } }, h('span', { class: 'rr-support__label', text: t.support.title }), icon('up', 16), icon('down', 16));
  const el = h('div', { class: 'rr-support' }, toggle, body);
  let expanded = false;
  const setOpen = (open: boolean): void => {
    expanded = open;
    el.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? t.support.hide : t.support.show;
    setHidden(body, !open);
  };
  toggle.addEventListener('click', () => setOpen(!expanded));
  setOpen(expanded);
  return el;
}

export function createSupportPrompt(): SupportPrompt {
  const link = supportLink();
  const skip = h('button', { class: 'rr-btn rr-btn--ghost rr-support-prompt__skip', attrs: { type: 'button', autofocus: '' } }, h('span', { class: 'rr-btn__label', text: t.support.skip }));
  const el = h(
    'dialog',
    { class: 'rr-support-prompt', attrs: { 'aria-labelledby': 'rr-support-prompt-title' } },
    h('h2', { class: 'rr-support-prompt__title', text: t.support.rendering, attrs: { id: 'rr-support-prompt-title' } }),
    h('p', { class: 'rr-support-prompt__text', text: t.support.text }),
    h('div', { class: 'rr-support-prompt__actions' }, link, skip),
  );
  skip.addEventListener('click', () => el.close());
  link.addEventListener('click', () => el.close());
  return {
    el,
    open() {
      if (!el.open) {
        el.showModal();
      }
    },
  };
}
