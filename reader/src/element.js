// <code-reader> custom element: the text inside the element is the code.
//   <code-reader language="c" theme="light" uri="src/main.c" line="40">int main(void) { ... }</code-reader>
// The reader instance is element.reader.

import { CodeReader } from './reader.js';

export function defineCodeReaderElement(name = 'code-reader', defaults = {}) {
  if (typeof customElements === 'undefined' || customElements.get(name)) return;
  customElements.define(name, class extends HTMLElement {
    static get observedAttributes() {
      return ['theme'];
    }

    connectedCallback() {
      if (this.reader) return;
      // Keep the source: the element can be moved (disconnected, then connected again)
      if (this._source == null) this._source = this.textContent.replace(/^\n/, '');
      const text = this._source;
      this.textContent = '';
      if (!this.style.display) this.style.display = 'block';
      this.reader = new CodeReader(this, { ...defaults, theme: this.getAttribute('theme') || defaults.theme || 'dark' });
      this.reader.setDocument(text, { uri: this.getAttribute('uri') || '', language: this.getAttribute('language') || undefined, line: Number(this.getAttribute('line')) || undefined });
    }

    attributeChangedCallback(attr, oldV, newV) {
      if (attr === 'theme' && this.reader && newV) this.reader.setTheme(newV);
    }

    disconnectedCallback() {
      if (this.reader) this.reader.dispose();
      this.reader = null;
    }
  });
}
