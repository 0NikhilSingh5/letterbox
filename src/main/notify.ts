import { Notification } from 'electron';
import { appIconPath } from './assets';

// Electron drops click handlers on notifications that get garbage collected, so hold on to them.
const live = new Set<Notification>();

/** Shows one of the app's own notifications. extra can give it a toastXml layout or silence it. */
export function notify(title: string, body: string, onClick?: () => void, extra?: Electron.NotificationConstructorOptions): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, icon: appIconPath(128), ...extra });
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
