from base64 import b64encode
import json
from pathlib import Path
from shutil import copyfile
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
src = root / 'src'
dist = root / 'dist'
extension = dist / 'extension'
version = json.loads((root / 'version.json').read_text())['version']
icon = 'data:image/png;base64,' + b64encode((src / 'extension/icon.png').read_bytes()).decode('ascii')


def read(path):
    return (src / path).read_text().replace('__GIST_ICON__', icon).replace('__VERSION__', version).rstrip() + '\n'


def platform(target):
    return read('locale.js') + read(target + '/platform.js') + read('preferences.js')


extension.mkdir(parents=True, exist_ok=True)
libraries = read('vendor/prism.js') + '\n' + read('vendor/marked.js')
workspace = read('workspace.js').replace('  /* __GIST_VENDOR_LIBRARIES__ */', libraries.rstrip())
launcher = read('launcher.js')
selection = read('selection.js')
metadata = read('userscript/metadata.txt')
body = ('\n(() => {\n  \'use strict\';\n  const globalThis = {};\n' +
        selection + platform('userscript') + launcher + workspace + '})();\n')
release_origin = 'https://github.com/joeljhou/gist-workspace/releases/latest/download/'
github_metadata = metadata.replace('// @noframes',
    f'// @updateURL    {release_origin}gist-workspace.meta.js\n'
    f'// @downloadURL  {release_origin}gist-workspace.user.js\n// @noframes')
script = dist / 'gist-workspace.user.js'
script.write_text(github_metadata + body)
(dist / 'gist-workspace.meta.js').write_text(github_metadata)
(dist / 'gist-workspace-greasyfork.user.js').write_text(metadata + body)

manifest = json.loads((src / 'extension/manifest.json').read_text())
manifest['version'] = version
(extension / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
for name, content in [('launcher.js', launcher), ('workspace.js', workspace), ('platform.js', platform('extension')),
                      ('selection.js', selection + read('extension/selection.js'))]:
    (extension / name).write_text(content)
(extension / 'background.js').write_text(read('locale.js') + read('extension/background.js'))
locales = [path.relative_to(src / 'extension') for path in sorted((src / 'extension/_locales').glob('*/messages.json'))]
for name in ['icon.png', *locales]:
    (extension / name).parent.mkdir(parents=True, exist_ok=True)
    copyfile(src / 'extension' / name, extension / name)

archive = dist / f'gist-workspace-chrome-{version}.zip'
with ZipFile(archive, 'w', ZIP_DEFLATED) as bundle:
    for name in ['manifest.json', 'background.js', 'platform.js', 'selection.js', 'launcher.js', 'workspace.js', 'icon.png', *locales]:
        bundle.write(extension / name, name)
print(script.relative_to(root), archive.relative_to(root))
