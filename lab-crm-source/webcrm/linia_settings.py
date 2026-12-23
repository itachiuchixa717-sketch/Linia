from .settings import *
from secrets import token_urlsafe
SECRET_KEY=token_urlsafe(48)
DATABASES={'default':{'ENGINE':'django.db.backends.sqlite3','NAME':BASE_DIR / 'linia-lab.sqlite3'}}
LANGUAGE_CODE='ru'
LANGUAGES=[('ru','Русский')]
ALLOWED_HOSTS=['127.0.0.1','localhost']
EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend'
MAILING=False
WEB_HELP=False
SESSION_COOKIE_NAME='linia_lab_session'
CSRF_COOKIE_NAME='linia_lab_csrf'
