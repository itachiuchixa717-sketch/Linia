"""Exercise the real lab_bridge.py with a fresh, isolated Django CRM database.

Usage: LiniaLab/env/Scripts/python.exe -B -I -X utf8 linia/checks/lab-crm-retry.py --crm-source PATH
Only Python sources are copied; the existing sandbox DB, data and settings state are not copied.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--crm-source', type=Path, required=True)
    source = parser.parse_args().crm_source.resolve(strict=True)
    bridge = Path(__file__).resolve().parents[1] / 'lab_bridge.py'
    with tempfile.TemporaryDirectory(prefix='linia-crm-retry-') as name:
        profile = Path(name)
        project = profile / 'LiniaLab' / 'django-crm'
        project.mkdir(parents=True)
        (project / "media").mkdir()
        for app in ('webcrm', 'crm', 'common', 'massmail', 'analytics', 'help', 'tasks', 'chat', 'voip', 'settings', 'quality'):
            origin = source / app
            assert origin.is_dir(), str(origin)
            for file in origin.rglob('*.py'):
                relative = file.relative_to(source)
                dest = project / relative
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, dest)
        env = dict(os.environ, LOCALAPPDATA=str(profile))
        init = f"""
import os,sys
from pathlib import Path
sys.path.insert(0,{str(project)!r})
os.environ['DJANGO_SETTINGS_MODULE']='webcrm.linia_settings'
import django
django.setup()
from django.conf import settings
assert Path(settings.DATABASES['default']['NAME']).resolve()==Path({str(project / 'linia-lab.sqlite3')!r})
assert not settings.MAILING
from django.core.management import call_command
call_command('migrate',interactive=False,verbosity=0,skip_checks=True)
from django.contrib.auth.models import User,Group
Group.objects.get_or_create(name='co-workers')
u=User.objects.create(username='IamLocalSALES')
u.groups.add(Group.objects.get_or_create(name='Local sales')[0])
"""
        args = [sys.executable,'-B','-I','-X','utf8']
        def run(script, stdin=None):
            return subprocess.run(args + script, cwd=project, env=env, input=stdin,
                                  capture_output=True, encoding='utf-8', timeout=60)
        boot = run(['-c',init])
        assert boot.returncode == 0, boot.stderr
        payload = dict(ticket='IT-0D070123', name='TEST synthetic', summary='Synthetic support case', status='В работе')
        def submit(data):
            return run([str(bridge)], json.dumps(data, ensure_ascii=False))
        first = submit(payload)
        second = submit(payload)
        assert first.returncode == 0, first.stderr
        assert second.returncode == 0, second.stderr
        a, b = json.loads(first.stdout), json.loads(second.stdout)
        assert a['created'] is True and b['created'] is False
        assert a['id'] == b['id'] and a['ticket'] == b['ticket'] == payload['ticket']
        conflict = submit(dict(payload, summary='Conflicting retry'))
        assert conflict.returncode != 0 and 'Conflict' in conflict.stderr, conflict.stderr
        check = run(['-c',f"""
import os,sys
sys.path.insert(0,{str(project)!r})
os.environ['DJANGO_SETTINGS_MODULE']='webcrm.linia_settings'
import django
django.setup()
from crm.models import Request
rows=Request.objects.filter(ticket='IT-0D070123')
assert rows.count()==1
assert rows.get().description=='Synthetic support case'
print('row_count=1 and original description intact')
"""])
        assert check.returncode == 0, check.stderr
        print(json.dumps(dict(first_created=a['created'], retry_created=b['created'], same_id=a['id']==b['id'], conflicting_retry_rejected=True, rows=1, original_preserved=True)))


if __name__ == '__main__':
    main()
