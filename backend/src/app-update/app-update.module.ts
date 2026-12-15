import { Controller, Get, Module, NotFoundException, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { Public } from '../common/auth-context';

/**
 * In-app updates for the Android app. The signed release APK and a small manifest live in
 * backend/app-releases/ (shipped with each deploy). Signed-in staff can check the latest version and
 * download it; Android still asks the person to confirm the install.
 */
const manifestSchema = z.object({
  versionCode: z.number().int().positive(),
  versionName: z.string().min(1).max(40),
  file: z.string().regex(/^[A-Za-z0-9._-]+\.apk$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().positive(),
  notes: z.string().max(2000).default(''),
  /** Vietnamese release notes (optional). */
  notesVi: z.string().max(2000).default(''),
  publishedAt: z.string().optional(),
});
export type AppReleaseManifest = z.infer<typeof manifestSchema>;

/** backend/app-releases, found from the compiled file (dist/app-update) or the working folder. */
export function releasesDir(): string {
  if (process.env.APP_RELEASES_DIR) return resolve(process.env.APP_RELEASES_DIR);
  const candidates = [join(__dirname, '..', 'app-releases'), join(__dirname, '..', '..', 'app-releases'), join(__dirname, '..', '..', '..', 'app-releases'), join(process.cwd(), 'app-releases')];
  return candidates.find((c) => existsSync(join(c, 'latest.json'))) ?? candidates[0];
}

function readManifest(): AppReleaseManifest | null {
  const path = join(releasesDir(), 'latest.json');
  if (!existsSync(path)) {
    // eslint-disable-next-line no-console
    console.warn(`In-app update: no release manifest at ${path}`);
    return null;
  }
  const parsed = manifestSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  return parsed.success ? parsed.data : null;
}

@Controller('app')
export class AppUpdateController {
  /** Latest Android release: the app compares versionCode with its own. Version info only, so public. */
  @Public()
  @Get('latest')
  latest() {
    const m = readManifest();
    if (!m) return { available: false };
    const { file: _file, ...rest } = m;
    return { available: true, ...rest, downloadPath: 'app/download' };
  }

  @Get('download')
  download(@Res({ passthrough: true }) res: Response): StreamableFile {
    const m = readManifest();
    if (!m) throw new NotFoundException('No app release published');
    const path = join(releasesDir(), m.file);
    if (!existsSync(path)) throw new NotFoundException('Release file missing');
    res.set({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(statSync(path).size),
      'Content-Disposition': `attachment; filename="omybuds-manager-${m.versionName}.apk"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(createReadStream(path));
  }
}

@Module({ controllers: [AppUpdateController] })
export class AppUpdateModule {}
