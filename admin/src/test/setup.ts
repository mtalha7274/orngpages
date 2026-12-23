import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

window.scrollTo = () => undefined;
// jsdom has no modal dialogs.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};
configure({ asyncUtilTimeout: 5_000 });

afterEach(cleanup);
