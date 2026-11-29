import { app, BrowserWindow, clipboard, ContextMenuParams, Menu, MenuItemConstructorOptions, shell, WebContents } from 'electron';
import { externalTarget } from './links';

// Windows menus treat & as a shortcut marker, so text from the page has to escape it.
const text = (value: string) => value.replace(/&/g, '&&');

/** The right-click menu a browser would show: spelling fixes, links, images, and editing. */
export function showContextMenu(contents: WebContents, params: ContextMenuParams): void {
  const groups: MenuItemConstructorOptions[][] = [];
  const flags = params.editFlags;

  if (params.misspelledWord) {
    const fixes: MenuItemConstructorOptions[] = params.dictionarySuggestions
      .slice(0, 6)
      .map((word) => ({ label: text(word), click: () => contents.replaceMisspelling(word) }));
    if (fixes.length === 0) fixes.push({ label: 'No suggestions', enabled: false });
    fixes.push({
      label: 'Add to dictionary',
      click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    groups.push(fixes);
  }

  const link = params.linkURL ? externalTarget(params.linkURL) : null;
  if (link) {
    groups.push([
      { label: 'Open link in browser', click: () => void shell.openExternal(link) },
      { label: 'Copy link address', click: () => clipboard.writeText(link) },
    ]);
  }

  if (params.mediaType === 'image' && params.srcURL) {
    groups.push([
      { label: 'Copy image', click: () => contents.copyImageAt(params.x, params.y) },
      { label: 'Copy image address', click: () => clipboard.writeText(params.srcURL) },
    ]);
  }

  if (params.isEditable) {
    groups.push([
      { label: 'Undo', accelerator: 'Ctrl+Z', registerAccelerator: false, enabled: flags.canUndo, click: () => contents.undo() },
      { label: 'Redo', accelerator: 'Ctrl+Y', registerAccelerator: false, enabled: flags.canRedo, click: () => contents.redo() },
    ]);
    groups.push([
      { label: 'Cut', accelerator: 'Ctrl+X', registerAccelerator: false, enabled: flags.canCut, click: () => contents.cut() },
      { label: 'Copy', accelerator: 'Ctrl+C', registerAccelerator: false, enabled: flags.canCopy, click: () => contents.copy() },
      { label: 'Paste', accelerator: 'Ctrl+V', registerAccelerator: false, enabled: flags.canPaste, click: () => contents.paste() },
      {
        label: 'Paste as plain text',
        accelerator: 'Ctrl+Shift+V',
        registerAccelerator: false,
        enabled: flags.canPaste,
        click: () => contents.pasteAndMatchStyle(),
      },
      { label: 'Select all', accelerator: 'Ctrl+A', registerAccelerator: false, enabled: flags.canSelectAll, click: () => contents.selectAll() },
    ]);
  } else if (params.selectionText.trim()) {
    const selection = params.selectionText.trim();
    const short = selection.length > 24 ? `${selection.slice(0, 24)}…` : selection;
    groups.push([
      { label: 'Copy', accelerator: 'Ctrl+C', registerAccelerator: false, click: () => contents.copy() },
      {
        label: `Search Google for “${text(short)}”`,
        click: () => void shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(selection)}`),
      },
    ]);
  }

  if (!app.isPackaged) {
    groups.push([{ label: 'Inspect', click: () => contents.inspectElement(params.x, params.y) }]);
  }

  const items = groups.flatMap((group, i): MenuItemConstructorOptions[] =>
    i === 0 ? group : [{ type: 'separator' }, ...group],
  );
  if (items.length === 0) return;
  const window = BrowserWindow.fromWebContents(contents) ?? BrowserWindow.getFocusedWindow() ?? undefined;
  Menu.buildFromTemplate(items).popup({ window });
}
