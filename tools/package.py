"""Regenerate ID7 rows and synchronize the release metadata."""
from pathlib import Path
import json
import xml.etree.ElementTree as ET
import sys
import re

root = Path(__file__).resolve().parents[1]
app = root / 'apps/yan_smart_cluster'
package = app / 'package'
ui = package / 'rhmiData/uiDescriptions/ID7'
version = sys.argv[1]
assert re.fullmatch(r'[0-9]+[.][0-9]+[.][0-9]+',version)
session = app/'src/session.js'
code, n = re.subn(r"const version = '[0-9.]+';",f"const version = '{version}';",session.read_text())
assert n == 1
session.write_text(code)
description = 'M Performance для прогрева и Sport, четыре стиля полосы, адаптивный Start/Stop и баланс в P. Только iDrive 7.'
rows = [
    ('master','Включить Smart Cluster'), ('status','Загрузка Smart Cluster ' + version),
    ('park','Подождите запуска меню'),
    ('replaceMap','Заменять карту BMW при прогреве'), ('summary','Сводка поездки в D'), ('stopBalance','Баланс Start/Stop'),
    ('parkReport','Сводка на карте в P'), ('archive','История в P'), ('health','Проверка данных в P'),
    ('fuelBar','Шкала расхода'), ('barStyle','Стиль полосы'), ('barPosition','Позиция шкалы'), ('barCounter','Средний на шкале'),
    ('flowInfo','Мгновенный расход'), ('flowTest','Источники расхода'),
    ('stopTimer','Таймер Start/Stop'), ('restartMl','Расход на запуск'), ('stopInfo','Состояние MSA'),
    ('stopStats','Автостопы'),
    ('layout','Расположение'), ('temperatures','Температуры'),
    ('oil','Масло двигателя'), ('coolant','Антифриз'), ('atf','Масло АКПП'),
    ('warmInfo','Оценка прогрева'),
    ('oilLimit','Порог масла'), ('coolantLimit','Порог антифриза'), ('atfLimit','Порог АКПП'),
    ('sport','Sport'), ('sportView','Вид Sport'), ('gPeaks','Пики G в D'), ('boost','Наддув'), ('power','Мощность'), ('torque','Момент'),
    ('graph','График мощности за 30 с'), ('peaks','Пики в D'),
    ('units','Единицы мощности'), ('night','Затемнение ночью'),
    ('base','Обычный вид'), ('dieselView','Дизель'), ('engineInfo','Двигатель'), ('motorTime','Работа двигателя'),
    ('dpfInfo','DPF'), ('dpfDistance','От ручной отметки DPF'), ('dpfSet','Поставить отметку DPF'), ('dpfClear','Удалить отметку DPF'),
    ('city','Город'), ('cityCounter','Счетчик города'), ('speedSource','Источник скорости'), ('avg','Средняя скорость'), ('fuel','Расход в городе'),
    ('highway','Трасса'), ('highwayFuel','Расход на трассе'), ('range','Запас хода'), ('tank','В баке'), ('switching','Автопереход на трассу'),
    ('endurance','Время по запасу хода'), ('rest','Напомнить об отдыхе'), ('driving','В движении с перерыва'),
    ('editLook','Настроить профиль'), ('theme','Стиль'), ('size','Размер на карте'),
    ('opacity','Плотность фона'), ('widget','Карточка'), ('position','Положение'), ('resetLook','Сбросить оформление'),
    ('keepTrips','Сохранять 10 поездок'), ('erase','Очистить историю поездок'),
    ('saved','Настройки'), ('reset','Сбросить настройки')
]


labels = ['flowTest','stopInfo','stopStats','stopBalance','flowInfo','status','park','saved','warmInfo','peaks','driving','gPeaks','engineInfo','motorTime','dpfInfo','dpfDistance']
main = app/'src/main.js'
code, count = re.subn(r'const keys = .*?;', 'const keys = '+repr([key for key, _ in rows])+';', main.read_text(), flags=re.S)
assert count == 1
code, count = re.subn(r'const labels = .*?;', 'const labels = '+repr(labels)+';',code)
assert count == 1
main.write_text(code)


def read(f):
    return json.loads(f.read_text())


def write(f,obj):
    f.write_text(json.dumps(obj,indent=2,ensure_ascii=False)+'\n')


for f in (app/'mgu-app.json',package/'package.json',package/'npm-shrinkwrap.json',package/'rhmiData/application.json'):
    obj = read(f)
    obj.get('application',obj)['version'] = version
    if f.name == 'mgu-app.json':
        obj['modules'] = ['src/'+k+'.js' for k in ['main','session','model','health','trip','history','appearance','profile','signals','consumption','autostop','render','strip','performance','bar','art']]
    if f.name == 'package.json':
        obj['description'] = description
        obj['mguAppStartType'] = 'autostart'
        if 'OFL.txt' not in obj['files']:
            obj['files'].append('OFL.txt')
    write(f,obj)
repo = read(root/'mgu-repo.json')
repo['components'][0]['description'] = description
write(root/'mgu-repo.json', repo)

tree = ET.parse(ui/'application.xml')
group = tree.find(".//layoutGroup[@name='List']")
for elem in group.findall('component'):
    group.remove(elem)
doc = read(ui/'uiDescription.json')
state = doc['containers']['1']
state['components'] = {'10': state['components']['10']}
for i,(name,label) in enumerate(rows,11):
    kind = 'label' if name in labels else 'button'
    focus = 0 if kind=='label' else 3
    elem = ET.SubElement(group,'component',id=str(i),type=kind,widget='LT_'+kind.title()+'_1Row')
    ET.SubElement(elem,'property',id='2',value='1')
    ET.SubElement(elem,'property',id='3',value=str(focus))
    state['components'][str(i)] = dict(type=kind,name=name,properties=dict(Visible=dict(value=1,type='UInt'),
        Focusable=dict(value=focus,type='UInt')),rows=[dict(Text=dict(value=label,type='Text'))])
ET.indent(tree,space='  ')
xml = ET.tostring(tree.getroot(),encoding='unicode').replace(' />','/>')
(ui/'application.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n'+xml+'\n')
write(ui/'uiDescription.json',doc)
