/**
 * Бэкап БД в Telegram: файл уходит в личку админу и закрепляется. При пустом томе данных
 * (Bothost стёр /app/data) cli/restore-backup достаёт закреплённый файл и восстанавливает базу.
 * Чистые функции без зависимостей от Nest — их использует и сервис, и CLI.
 */

export class TgApiError extends Error {}

async function call<T>(token: string, method: string, body?: FormData | Record<string, unknown>): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: isForm ? undefined : { 'content-type': 'application/json' },
    body: isForm ? body : JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(120_000),
  });
  const json = (await res.json()) as { ok: boolean; result: T; description?: string };
  if (!json.ok) throw new TgApiError(`${method}: ${json.description ?? res.status}`);
  return json.result;
}

export const BACKUP_NAME_RE = /^app-.*\.db\.gz$/;
/** Лимит Bot API на отправку файла — 50 МБ. */
export const TG_MAX_BYTES = 49 * 1024 * 1024;

/** Отправить бэкап и закрепить. Возвращает id сообщения. */
export async function sendBackup(token: string, chatId: string, name: string, gz: Buffer, caption: string): Promise<number> {
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('disable_notification', 'true');
  form.set('caption', caption);
  form.set('document', new Blob([new Uint8Array(gz)], { type: 'application/gzip' }), name);
  const msg = await call<{ message_id: number }>(token, 'sendDocument', form);
  await call(token, 'pinChatMessage', { chat_id: chatId, message_id: msg.message_id, disable_notification: true });
  return msg.message_id;
}

/**
 * Заменить файл в уже отправленном (закреплённом) сообщении — без нового сообщения в чате.
 * false — править нельзя (сообщение удалено/слишком старое): вызывающий отправит новое.
 */
export async function editBackup(token: string, chatId: string, messageId: number, name: string, gz: Buffer, caption: string): Promise<boolean> {
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('message_id', String(messageId));
  form.set('media', JSON.stringify({ type: 'document', media: 'attach://file', caption }));
  form.set('file', new Blob([new Uint8Array(gz)], { type: 'application/gzip' }), name);
  try {
    await call(token, 'editMessageMedia', form);
    return true;
  } catch (err) {
    if (err instanceof TgApiError) return false;
    throw err;
  }
}

export async function deleteMessage(token: string, chatId: string, messageId: number): Promise<void> {
  await call(token, 'deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => undefined);
}

/** Закреплённый бэкап в чате. null — чата/закрепа/файла нет. Сетевые ошибки пробрасываются. */
export async function findPinnedBackup(token: string, chatId: string): Promise<{ fileId: string; name: string } | null> {
  try {
    const chat = await call<{ pinned_message?: { document?: { file_id: string; file_name?: string } } }>(token, 'getChat', { chat_id: chatId });
    const doc = chat.pinned_message?.document;
    if (!doc || !BACKUP_NAME_RE.test(doc.file_name ?? '')) return null;
    return { fileId: doc.file_id, name: doc.file_name ?? '' };
  } catch (err) {
    if (err instanceof TgApiError) return null;
    throw err;
  }
}

export async function downloadFile(token: string, fileId: string): Promise<Buffer> {
  const file = await call<{ file_path: string }>(token, 'getFile', { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
