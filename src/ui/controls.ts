import { t } from '../i18n';
import { h, setText } from './dom';

export interface Control<T> {
  el: HTMLElement;
  set(value: T): void;
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  title?: string;
  content?: Node;
}

export interface SegmentedConfig<T extends string> {
  name: string;
  label: string;
  options: Array<SegmentOption<T>>;
  variant?: 'text' | 'icon' | 'card';
  onSelect(value: T): void;
}

export function segmented<T extends string>(config: SegmentedConfig<T>): Control<T> {
  const variant = config.variant ?? 'text';
  const el = h('div', {
    class: `rr-seg rr-seg--${variant}`,
    attrs: { role: 'radiogroup', 'aria-label': config.label },
    data: { setting: config.name },
  });
  const buttons = new Map<T, HTMLButtonElement>();
  for (const option of config.options) {
    const button = h('button', {
      class: 'rr-seg__option',
      title: option.title ?? (variant === 'icon' ? option.label : undefined),
      attrs: { type: 'button', role: 'radio', 'aria-checked': 'false', 'aria-label': option.label },
      data: { value: option.value },
    });
    if (option.content) {
      button.append(option.content);
    }
    if (variant !== 'icon') {
      button.append(h('span', { class: 'rr-seg__label', text: option.label }));
    }
    button.addEventListener('click', () => config.onSelect(option.value));
    buttons.set(option.value, button);
    el.append(button);
  }
  return {
    el,
    set(value) {
      for (const [key, button] of buttons) {
        const active = key === value;
        if (button.classList.contains('is-active') !== active) {
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-checked', String(active));
        }
      }
    },
  };
}

export interface SliderConfig {
  name: string;
  label: string;
  min: number;
  max: number;
  step: number;
  format(value: number): string;
  onInput(value: number): void;
}

export function slider(config: SliderConfig): Control<number> {
  const readout = h('output', { class: 'rr-slider__value' });
  const input = h('input', {
    class: 'rr-range',
    attrs: {
      type: 'range',
      min: String(config.min),
      max: String(config.max),
      step: String(config.step),
      'aria-label': config.label,
    },
    data: { setting: config.name },
  });
  const paint = (value: number): void => {
    const ratio = (value - config.min) / (config.max - config.min);
    input.style.setProperty('--rr-fill', `${Math.min(100, Math.max(0, ratio * 100)).toFixed(2)}%`);
    setText(readout, config.format(value));
  };
  input.addEventListener('input', () => {
    const value = Number(input.value);
    paint(value);
    config.onInput(value);
  });
  const el = h(
    'label',
    { class: 'rr-slider' },
    h('span', { class: 'rr-slider__head' }, h('span', { class: 'rr-slider__label', text: config.label }), readout),
    input,
  );
  return {
    el,
    set(value) {
      if (Number(input.value) !== value) {
        input.value = String(value);
      }
      paint(value);
    },
  };
}

export interface ToggleConfig {
  name: string;
  label: string;
  hint?: string;
  onChange(value: boolean): void;
}

export function toggle(config: ToggleConfig): Control<boolean> {
  const input = h('input', {
    class: 'rr-toggle__input',
    attrs: { type: 'checkbox', role: 'switch' },
    data: { setting: config.name },
  });
  input.addEventListener('change', () => config.onChange(input.checked));
  const el = h(
    'label',
    { class: 'rr-toggle' },
    h(
      'span',
      { class: 'rr-toggle__text' },
      h('span', { class: 'rr-toggle__label', text: config.label }),
      config.hint ? h('span', { class: 'rr-toggle__hint', text: config.hint }) : null,
    ),
    input,
    h('span', { class: 'rr-toggle__track', attrs: { 'aria-hidden': 'true' } }),
  );
  return {
    el,
    set(value) {
      if (input.checked !== value) {
        input.checked = value;
      }
    },
  };
}

export interface SwatchConfig {
  name: string;
  label: string;
  colors: Array<{ value: string; label: string }>;
  onPick(value: string): void;
}

export function swatches(config: SwatchConfig): Control<string> {
  const el = h('div', {
    class: 'rr-swatches',
    attrs: { role: 'radiogroup', 'aria-label': config.label },
    data: { setting: config.name },
  });
  const buttons = new Map<string, HTMLButtonElement>();
  for (const color of config.colors) {
    const button = h('button', {
      class: 'rr-swatch',
      title: color.label,
      attrs: { type: 'button', role: 'radio', 'aria-checked': 'false', 'aria-label': color.label },
      data: { value: color.value },
    });
    button.style.setProperty('--rr-swatch', color.value);
    button.addEventListener('click', () => config.onPick(color.value));
    buttons.set(color.value, button);
    el.append(button);
  }
  const picker = h('input', {
    class: 'rr-swatch-custom__input',
    attrs: { type: 'color', 'aria-label': t.colors.customFor(config.label) },
    data: { setting: `${config.name}Custom` },
  });
  const hex = h('span', { class: 'rr-swatch-custom__hex' });
  const custom = h('label', { class: 'rr-swatch-custom', title: t.colors.custom }, picker, hex);
  picker.addEventListener('input', () => config.onPick(picker.value.toLowerCase()));
  el.append(custom);
  return {
    el,
    set(value) {
      const normalized = value.toLowerCase();
      let matched = false;
      for (const [key, button] of buttons) {
        const active = key === normalized;
        matched = matched || active;
        if (button.classList.contains('is-active') !== active) {
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-checked', String(active));
        }
      }
      custom.classList.toggle('is-active', !matched);
      custom.style.setProperty('--rr-swatch', normalized);
      if (picker.value.toLowerCase() !== normalized) {
        picker.value = normalized;
      }
      setText(hex, normalized.toUpperCase());
    },
  };
}

export interface TextFieldConfig {
  name: string;
  label: string;
  placeholder: string;
  maxLength?: number;
  onInput(value: string): void;
}

export function textField(config: TextFieldConfig): Control<string> & { input: HTMLInputElement } {
  const input = h('input', {
    class: 'rr-input',
    attrs: {
      type: 'text',
      placeholder: config.placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(config.maxLength ?? 120),
    },
    data: { setting: config.name },
  });
  input.addEventListener('input', () => config.onInput(input.value));
  const el = h('label', { class: 'rr-field' }, h('span', { class: 'rr-field__label', text: config.label }), input);
  return {
    el,
    input,
    set(value) {
      if (input.value !== value && document.activeElement !== input) {
        input.value = value;
      }
    },
  };
}

export function group(title: string, ...children: Array<Node | null>): HTMLElement {
  const el = h('section', { class: 'rr-group' }, h('h3', { class: 'rr-group__title', text: title }));
  for (const child of children) {
    if (child) {
      el.append(child);
    }
  }
  return el;
}

export function row(label: string, control: Node): HTMLElement {
  return h('div', { class: 'rr-row' }, h('span', { class: 'rr-row__label', text: label }), control);
}

export interface ConfirmButton {
  el: HTMLButtonElement;
  setNeedsConfirm(value: boolean): void;
}

export function confirmButton(
  content: Node,
  label: string,
  confirmLabel: string,
  className: string,
  onConfirm: () => void,
): ConfirmButton {
  const text = h('span', { class: 'rr-btn__label', text: label });
  const el = h('button', { class: className, attrs: { type: 'button' } }, content, text);
  let needsConfirm = true;
  let armed = false;
  let timer = 0;
  const disarm = (): void => {
    armed = false;
    window.clearTimeout(timer);
    el.classList.remove('is-armed');
    setText(text, label);
  };
  el.addEventListener('click', () => {
    if (!needsConfirm || armed) {
      disarm();
      onConfirm();
      return;
    }
    armed = true;
    el.classList.add('is-armed');
    setText(text, confirmLabel);
    timer = window.setTimeout(disarm, 3200);
  });
  el.addEventListener('blur', disarm);
  return {
    el,
    setNeedsConfirm(value) {
      needsConfirm = value;
      if (!value && armed) {
        disarm();
      }
    },
  };
}
