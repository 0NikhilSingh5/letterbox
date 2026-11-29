import { Notification } from 'electron';
import { appIconPath } from './assets';

// Electron drops click handlers on notifications that get garbage collected, so hold on to them.
const live = new Set<Notification>();

/** Shows one of the app's own notifications. Gmail's mail notifications don't go through here. */
export function notify(title: string, body: string, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, icon: appIconPath(128) });
  live.add(notification);
  const release = () => live.delete(notification);
  notification.on('click', () => {
    release();
    onClick?.();
  });
  notification.on('close', release);
  notification.on('failed', release);
  notification.show();
}
