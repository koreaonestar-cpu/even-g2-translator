#!/usr/bin/env python3
"""Push a directory tree to a GitHub branch using the Git Data API through `gh api`.

Usage: python3 deploy_api.py <owner/repo> <branch> <dir> <message> [--parent-branch main]
"""
import base64
import json
import os
import subprocess
import sys

REPO = sys.argv[1]
BRANCH = sys.argv[2]
DIR = sys.argv[3]
MESSAGE = sys.argv[4]
PARENT = None
if len(sys.argv) > 6 and sys.argv[5] == '--parent-branch':
    PARENT = sys.argv[6]


def gh(method, path, data=None, ok_codes=()):
    cmd = ['gh', 'api', '-X', method, path]
    inp = None
    if data is not None:
        cmd += ['--input', '-']
        inp = json.dumps(data)
    r = subprocess.run(cmd, input=inp, capture_output=True, text=True)
    if r.returncode != 0:
        msg = (r.stderr or r.stdout).strip()
        if any(str(c) in msg for c in ok_codes):
            return None
        raise RuntimeError(f'{method} {path} failed: {msg[:600]}')
    out = r.stdout.strip()
    return json.loads(out) if out else None


def files_in(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ('.git', 'node_modules', 'dist')]
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            out.append((rel, full))
    out.sort()
    return out


files = files_in(DIR)
print(f'{len(files)} files from {DIR}')

tree = []
for rel, full in files:
    with open(full, 'rb') as f:
        b64 = base64.b64encode(f.read()).decode('ascii')
    blob = gh('POST', f'/repos/{REPO}/git/blobs', {'content': b64, 'encoding': 'base64'})
    tree.append({'path': rel, 'mode': '100644', 'type': 'blob', 'sha': blob['sha']})
    print(' blob', rel, blob['sha'][:10])

new_tree = gh('POST', f'/repos/{REPO}/git/trees', {'tree': tree})
parents = []
if PARENT:
    ref = gh('GET', f'/repos/{REPO}/git/ref/heads/{PARENT}', ok_codes=(404,))
    if ref:
        parents = [ref['object']['sha']]
commit_body = {'message': MESSAGE, 'tree': new_tree['sha']}
if parents:
    commit_body['parents'] = parents
commit = gh('POST', f'/repos/{REPO}/git/commits', commit_body)
print('commit', commit['sha'])

existing = gh('GET', f'/repos/{REPO}/git/ref/heads/{BRANCH}', ok_codes=(404,))
if existing:
    res = gh('PATCH', f'/repos/{REPO}/git/refs/heads/{BRANCH}', {'sha': commit['sha'], 'force': True})
else:
    res = gh('POST', f'/repos/{REPO}/git/refs', {'ref': f'refs/heads/{BRANCH}', 'sha': commit['sha']})
print('ref updated', res['ref'], res['object']['sha'][:10])
