import './interaction-prompt.css';

export class InteractionPrompt {
  constructor(root) {
    this.root = root;
    this.button = root.querySelector('button');
    this.label = this.button.querySelector('span');
    this.visible = false;
  }

  setLabel(label) {
    if (this.label.textContent !== label) this.label.textContent = label;
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.root.classList.toggle('is-visible', visible);
    this.root.setAttribute('aria-hidden', String(!visible));
    this.button.disabled = !visible;
  }
}
