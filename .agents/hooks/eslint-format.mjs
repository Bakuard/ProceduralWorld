import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function readStdin() {
    try {
        return fs.readFileSync(0, 'utf8');
    } catch {
        return '';
    }
}

function main() {
    const raw = readStdin();
    if(!raw.trim()) return;

    let payload;
    try {
        payload = JSON.parse(raw);
    } catch {
        return;
    }

    if(payload.error) return;

    const args = payload.toolCall?.args;
    const targetPath = args?.Path || args?.TargetFile || args?.file_path || args?.path;
    if(!targetPath || typeof targetPath !== 'string') return;

    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const projectRoot = path.resolve(scriptDir, '..', '..');
    const resolvedTarget = path.resolve(payload.cwd || projectRoot, targetPath);

    // Only format JS files inside src/
    const srcRoot = path.join(projectRoot, 'src');
    const rel = path.relative(srcRoot, resolvedTarget);
    if(rel.startsWith('..') || path.isAbsolute(rel)) return;
    if(!/\.(m|c)?js$/i.test(resolvedTarget)) return;
    if(!fs.existsSync(resolvedTarget)) return;

    const eslintBin = path.join(projectRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'eslint.cmd' : 'eslint');
    if(!fs.existsSync(eslintBin)) return;

    try {
        execFileSync(eslintBin, ['--fix', resolvedTarget], {
            cwd: projectRoot,
            stdio: 'ignore',
            timeout: 10000
        });
    } catch {
        // Ignore formatting errors (e.g. partial edits with syntax errors)
    }
}

main();
process.stdout.write('{}\n');
