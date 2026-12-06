import { Injectable, Logger } from '@nestjs/common';
import { S3Client, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadEnv, features } from '../config/env';
import { randomToken } from '../common/crypto';

const ALLOWED = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
]);

/** S3-совместимое хранилище: фото призов, медиа рассылок, бэкапы. В БД — только URL. */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly env = loadEnv();
  private readonly client: S3Client | null = features(this.env).s3
    ? new S3Client({
        region: this.env.S3_REGION,
        endpoint: this.env.S3_ENDPOINT,
        forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
        credentials: { accessKeyId: this.env.S3_ACCESS_KEY_ID!, secretAccessKey: this.env.S3_SECRET_ACCESS_KEY! },
      })
    : null;

  get enabled() {
    return Boolean(this.client);
  }

  publicUrl(key: string) {
    if (this.env.S3_PUBLIC_URL) return `${this.env.S3_PUBLIC_URL.replace(/\/$/, '')}/${key}`;
    return `${(this.env.S3_ENDPOINT ?? '').replace(/\/$/, '')}/${this.env.S3_BUCKET}/${key}`;
  }

  /** Загрузка медиа. Без S3 — аварийно в /data/uploads (раздаётся по /uploads). */
  async uploadMedia(buf: Buffer, contentType: string, folder: 'prizes' | 'broadcasts' | 'banners' | 'giveaways'): Promise<string> {
    const ext = ALLOWED.get(contentType);
    if (!ext) throw new Error('Недопустимый тип файла');
    if (buf.length > 20 * 1024 * 1024) throw new Error('Файл больше 20 МБ');
    const key = `${folder}/${Date.now()}-${randomToken(6)}.${ext}`;
    if (this.client) {
      await this.client.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, Body: buf, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' }));
      return this.publicUrl(key);
    }
    const dir = join(this.env.DATA_DIR, 'uploads', folder);
    await mkdir(dir, { recursive: true });
    await writeFile(join(this.env.DATA_DIR, 'uploads', key), buf);
    this.logger.warn({ msg: 'S3 not configured: media stored locally', key });
    return `/uploads/${key}`;
  }

  async uploadPrivate(key: string, body: Buffer, contentType: string) {
    if (!this.client) throw new Error('S3 не настроен');
    await this.client.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
  }

  async list(prefix: string) {
    if (!this.client) return [];
    const res = await this.client.send(new ListObjectsV2Command({ Bucket: this.env.S3_BUCKET, Prefix: prefix, MaxKeys: 100 }));
    return (res.Contents ?? []).map((o) => ({ key: o.Key ?? '', size: o.Size ?? 0, at: o.LastModified?.toISOString() ?? null }));
  }
}
