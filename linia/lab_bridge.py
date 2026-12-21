"""Import one synthetic support ticket into the dedicated local Django CRM sandbox."""
import json
import os
import re
import sys
from pathlib import Path

root = Path(os.environ["LOCALAPPDATA"]) / "LiniaLab" / "django-crm"
sys.path.insert(0,str(root))
os.environ["DJANGO_SETTINGS_MODULE"] = "webcrm.linia_settings"
import django
django.setup()
from django.conf import settings
from django.contrib.auth.models import User
from django.db import transaction
from crm.models import Request

def submit(data):
    db = settings.DATABASES['default']
    if db['ENGINE']!='django.db.backends.sqlite3' or Path(db['NAME']).resolve()!=root.resolve()/'linia-lab.sqlite3' or settings.MAILING:
        raise RuntimeError('Invalid sandbox')
    ticket = data['ticket']
    if not re.fullmatch(r'IT-[A-F0-9]{8}',ticket):
        raise ValueError('Invalid reference')
    if data['status'] not in ['В работе','Наставнику','Успех','Перезвонить','Отказ']:
        raise ValueError('Unknown outcome')
    owner = User.objects.get(username='IamLocalSALES')
    values = dict(request_for='Линия · '+ticket,first_name=data['name'].strip()[:80] or 'Тест',
        description=data['summary'][:2000],remark=data['status'],case=True,
        department=owner.groups.get(name='Local sales'),owner=owner,pending=True)
    with transaction.atomic():
        request,created=Request.objects.get_or_create(ticket=ticket,defaults=values)
        if any(getattr(request,k)!=values[k] for k in ('request_for','description','first_name','remark','owner')):
            raise ValueError('Conflict')
        request.refresh_from_db()
        return dict(id=request.pk,created=created,ticket=request.ticket)

if __name__=='__main__':
    data=json.loads(sys.stdin.buffer.read(20000).decode('utf8'))
    print(json.dumps(submit(data)))
