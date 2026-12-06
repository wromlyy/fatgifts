import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { nftFragmentUrls, parseNftLink } from '@fw/shared';
import { KvService } from '../common/kv.service';
import { StorageService } from '../system/storage.service';
import { Errors } from '../common/errors';
import { baseTitle, isAllowedNftHost, parseFragmentJson, parseNftPage, type NftAttr, type NftData } from './nft-import.core';

export interface NftImport {
  slug: string;
  num: number;
  /** «Plush Pepe» */
  title: string;
  /** Картинка: на превью — исходный адрес, после save() — /uploads/... */
  imageUrl: string;
  model: NftAttr | null;
  backdrop: NftAttr | null;
  symbol: NftAttr | null;
  issued: string | null;
  sourceUrl: string;
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const MAX_IMAGE = 5 * 1024 * 1024;
const CACHE_TTL = 3600;

/** NFT по ссылке t.me/nft/<slug>-<num>: данные со страницы, запасной источник — Fragment. */
@Injectable()
export class NftImportService {
  private readonly logger = new Logger(NftImportService.name);

  constructor(
    private readonly kv: KvService,
    private readonly storage: StorageService,
  ) {}

  private async get(url: string, accept: string): Promise<Response> {
    if (!isAllowedNftHost(url)) throw Errors.validation('Адрес не разрешён');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, redirect: 'follow', signal: ctrl.signal });
      if (!isAllowedNftHost(res.url || url)) throw Errors.validation('Адрес не разрешён');
      return res;
    } finally {
      clearTimeout(t);
    }
  }

  /** Данные NFT без сохранения (кеш 1 час). */
  async fetchNft(link: string): Promise<NftImport> {
    const parsed = parseNftLink(link);
    if (!parsed) throw Errors.validation('Ссылка не похожа на NFT. Пример: https://t.me/nft/PlushPepe-1');
    const key = `nft:import:${parsed.slug.toLowerCase()}-${parsed.num}`;
    const cached = await this.kv.getJson<NftImport>(key);
    if (cached) return cached;

    let data: NftData | null = null;
    try {
      const res = await this.get(parsed.url, 'text/html');
      if (res.ok) data = parseNftPage(await res.text());
    } catch (err) {
      this.logger.warn({ msg: 't.me/nft fetch failed', slug: parsed.slug, error: String((err as Error)?.message ?? err) });
    }
    const frag = nftFragmentUrls(parsed.slug, parsed.num);
    if (!data?.model || !data.imageUrl) {
      try {
        const res = await this.get(frag.json, 'application/json');
        if (res.ok) {
          const f = parseFragmentJson(await res.json());
          data = {
            title: data?.title ?? f.title,
            imageUrl: data?.imageUrl ?? f.imageUrl,
            model: data?.model ?? f.model,
            backdrop: data?.backdrop ?? f.backdrop,
            symbol: data?.symbol ?? f.symbol,
            issued: data?.issued ?? null,
          };
        }
      } catch (err) {
        this.logger.warn({ msg: 'fragment fetch failed', slug: parsed.slug, error: String((err as Error)?.message ?? err) });
      }
    }
    if (!data || (!data.title && !data.model)) throw Errors.validation('NFT не найден. Проверьте ссылку');
    // Для превью и сохранения предпочитаем Fragment .webp (часто с альфой), а не og:image JPEG с плотным фоном.
    const imageUrl =
      (data.imageUrl && isAllowedNftHost(data.imageUrl) && /\.webp(\?|$)/i.test(data.imageUrl) ? data.imageUrl : null) ||
      frag.webp ||
      (data.imageUrl && isAllowedNftHost(data.imageUrl) ? data.imageUrl : frag.jpg);
    const out: NftImport = {
      slug: parsed.slug,
      num: parsed.num,
      title: baseTitle(data.title, parsed.slug),
      imageUrl,
      model: data.model,
      backdrop: data.backdrop,
      symbol: data.symbol,
      issued: data.issued,
      sourceUrl: parsed.url,
    };
    await this.kv.setJson(key, out, CACHE_TTL);
    return out;
  }

  private nobgScript(): string | null {
    const candidates = [
      process.env.NFT_NOBG_SCRIPT,
      resolve(process.cwd(), 'scripts/nft_nobg.py'),
      resolve(__dirname, '../../../../scripts/nft_nobg.py'),
      resolve(__dirname, '../../scripts/nft_nobg.py'),
    ];
    return candidates.find((p): p is string => Boolean(p) && existsSync(p as string)) ?? null;
  }

  private nobgPython(): string {
    return process.env.NFT_PYTHON || process.env.PYTHON || 'python3';
  }

  /** Снять однотонный фон с краёв (Pillow). Нет python/pillow — вернёт null, сохранится исходник. */
  private async stripBackground(buf: Buffer, ext: string): Promise<Buffer | null> {
    const script = this.nobgScript();
    if (!script) return null;
    const dir = await mkdtemp(join(tmpdir(), 'nft-nobg-'));
    const input = join(dir, `in.${ext === 'jpeg' ? 'jpg' : ext}`);
    const output = join(dir, 'out.png');
    try {
      await writeFile(input, buf);
      const code = await new Promise<number>((resolveCode) => {
        const child = spawn(this.nobgPython(), [script, input, output, '--fuzz', '35'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        child.stderr.on('data', (c: Buffer) => {
          err += c.toString();
        });
        child.on('error', () => resolveCode(1));
        child.on('close', (c) => resolveCode(c ?? 1));
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* ignore */
          }
          resolveCode(1);
        }, 20_000);
      });
      if (code !== 0 || !existsSync(output)) {
        if (err) this.logger.warn({ msg: 'nft nobg failed', error: err.slice(0, 200) });
        return null;
      }
      const out = await readFile(output);
      return out.length > 0 && out.length <= MAX_IMAGE ? out : null;
    } catch (err) {
      this.logger.warn({ msg: 'nft nobg error', error: String((err as Error)?.message ?? err) });
      return null;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Скачать картинку (до 5 МБ) без фона и сохранить в uploads/S3. */
  async saveImage(nft: NftImport): Promise<string> {
    const frag = nftFragmentUrls(nft.slug, nft.num);
    // Сначала webp Fragment (лучше качество + альфа), потом large.jpg, потом og:image со страницы.
    const urls = [...new Set([frag.webp, frag.jpg, nft.imageUrl].filter(Boolean))];
    for (const url of urls) {
      try {
        const res = await this.get(url, 'image/*');
        const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (!res.ok || !type.startsWith('image/')) continue;
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > MAX_IMAGE) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > MAX_IMAGE) continue;
        const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
        const stripped = await this.stripBackground(buf, ext);
        if (stripped) {
          this.logger.log({ msg: 'nft image without background', slug: nft.slug, num: nft.num, bytes: stripped.length });
          return await this.storage.uploadMedia(stripped, 'image/png', 'prizes');
        }
        return await this.storage.uploadMedia(buf, type, 'prizes');
      } catch (err) {
        this.logger.warn({ msg: 'nft image download failed', url, error: String((err as Error)?.message ?? err) });
      }
    }
    throw Errors.validation('Не удалось скачать картинку NFT. Загрузите фото вручную');
  }

  /** Данные для полей приза. */
  static prizeFields(nft: NftImport) {
    return {
      nftSlug: nft.slug,
      nftNumber: nft.num,
      nftModel: nft.model?.name ?? null,
      nftBackdrop: nft.backdrop?.name ?? null,
      nftSymbol: nft.symbol?.name ?? null,
      nftAttrsJson: JSON.stringify({ model: nft.model, backdrop: nft.backdrop, symbol: nft.symbol, issued: nft.issued }),
      nftUrl: nft.sourceUrl,
    };
  }
}
