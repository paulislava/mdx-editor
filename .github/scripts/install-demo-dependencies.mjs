import { accessSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const lockPath = 'package-lock.json';
const originalLock = readFileSync(lockPath, 'utf8');
const lock = JSON.parse(originalLock);
const frontend = lock.packages['node_modules/@paulislava/mdx-editor-frontend'];
const tarball = resolve(process.env.RUNNER_TEMP ?? '.', `paulislava-mdx-editor-frontend-${frontend.version}.tgz`);
accessSync(tarball);

// The public demo can build before the mirrored frontend dependency is published in npm.
frontend.resolved = `file:${tarball}`;
delete frontend.integrity;
try {
    writeFileSync(lockPath, JSON.stringify(lock));
    const install = spawnSync('npm', ['ci'], { stdio: 'inherit' });
    if (install.error) throw install.error;
    process.exitCode = install.status ?? 1;
} finally {
    writeFileSync(lockPath, originalLock);
}
