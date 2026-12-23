"""Downloads the third-party assets person.py needs (see ASSETS.md) into the git-ignored assets folder.

First install the MPFB add-on into the project's own Blender profile, from the repo root:
  export BLENDER_USER_RESOURCES="$PWD/render/desk/assets/blender_user"
  blender -b --online-mode --command extension sync
  blender -b --online-mode --command extension install --enable mpfb
Then: python3 render/desk/fetch_assets.py
"""
import argparse
import tempfile
import urllib.request
import zipfile
from pathlib import Path

DATA = Path(__file__).parent / 'assets/blender_user/extensions/.user/blender_org/mpfb/data'
BASE = 'https://files.makehumancommunity.org/asset_packs'
# Only these folders are kept from each pack; the packs themselves are large.
PACKS = {
    'glasses01/glasses01_cc0': ['clothes/kwnet_at_optical_glasses'],
    'shirts01/shirts01_cc0': ['clothes/toigo_fisherman_sweater'],
    'shoes02/shoes02_ccby': ['clothes/punkduck_tennis_shoes'],
    'pants02/pants02_ccby': ['clothes/mindfront_male_trousers_2'],
    'makehuman_system_assets/makehuman_system_assets_cc0': ['eyebrows/eyebrow009', 'eyes', 'skins/young_caucasian_male2'],
}


def fetch(pack, folders, target):
    """Download one pack to a temporary file, unpack the wanted folders, and drop the zip."""
    with tempfile.TemporaryFile() as tmp:
        request = urllib.request.Request(f'{BASE}/{pack}.zip', headers={'User-Agent': 'asset-fetch'})
        with urllib.request.urlopen(request, timeout=60) as response:
            while chunk := response.read(1 << 20):
                tmp.write(chunk)
        with zipfile.ZipFile(tmp) as archive:
            for folder in folders:
                names = [n for n in archive.namelist() if n.startswith(folder + '/')]
                if not names:
                    raise SystemExit(f'{folder} is missing from {pack}')
                archive.extractall(target, names)
                print(f'{folder}: {len(names)} entries')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', type=Path, default=DATA)
    target = parser.parse_args().target
    for pack, folders in PACKS.items():
        fetch(pack, folders, target)
