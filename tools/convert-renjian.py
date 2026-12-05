#!/usr/bin/env python3
import re, json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAME = ROOT / 'games' / 'renjian'

files = [
    ('PROLOGUE-DRAFT.md', 'p', '序章 · 除名'),
    ('CHAPTER-01-DRAFT.md', 'c1_', '第一章 · 青溪'),
    ('CHAPTER-02-DRAFT.md', 'c2_', '第二章 · 山雨'),
    ('CHAPTER-03-DRAFT.md', 'c3_', '第三章 · 杂役'),
    ('CHAPTER-04-DRAFT.md', 'c4_', '第四章 · 药园'),
    ('CHAPTER-05-DRAFT.md', 'c5_', '第五章 · 问心'),
    ('CHAPTER-06-DRAFT.md', 'c6_', '第六章 · 归家'),
    ('CHAPTER-07-DRAFT.md', 'c7_', '第七章 · 大比'),
    ('CHAPTER-08-DRAFT.md', 'c8_', '第八章 · 夜宴'),
    ('CHAPTER-09-DRAFT.md', 'c9_', '第九章 · 裂痕'),
    ('CHAPTER-10-DRAFT.md', 'c10_', '第十章 · 南疆'),
    ('CHAPTER-11-DRAFT.md', 'c11_', '第十一章 · 西荒'),
    ('CHAPTER-12-DRAFT.md', 'c12_', '第十二章 · 北冥'),
    ('CHAPTER-13-DRAFT.md', 'c13_', '第十三章 · 人间'),
]

STATS = {'修为', '道心', '灵石'}
RELATIONS = {'苏晚', '老周', '陆见雪', '沈青梧', '阿石', '裴照', '阿禾', '陆承渊', '陆见渊', '祝明烛', '白衡', '玄微', '阿萤'}

def js(v):
    return json.dumps(v, ensure_ascii=False)

def parse_obj(s):
    # { 苏晚: 1 } -> {"苏晚": 1}
    s = s.strip()
    s = re.sub(r'([{,]\s*)([\u4e00-\u9fa5A-Za-z_][\w\u4e00-\u9fa5]*)(\s*:)', r'\1"\2"\3', s)
    s = s.replace("'", '"')
    s = re.sub(r':\s*\+', ': ', s)
    return json.loads(s)

def parse_effect_snippets(line):
    eff = {}
    for code in re.findall(r'`([^`]+)`', line):
        code = code.strip()
        if code.startswith('next:'):
            continue
        m = re.match(r'^(items|relations|rep):\s*(\{.*\})\s*$', code)
        if m:
            eff[m.group(1)] = parse_obj(m.group(2))
            continue
        m = re.match(r'^flags:\s*(\[.*\])\s*$', code)
        if m:
            eff.setdefault('flags', [])
            for f in parse_obj(m.group(1)):
                if f not in eff['flags']:
                    eff['flags'].append(f)
            continue
        m = re.match(r'^([^\s]+)\s*([+-]\d+)$', code)
        if m:
            k, d = m.group(1), int(m.group(2))
            if k in STATS:
                eff[k] = eff.get(k, 0) + d
            elif k in RELATIONS:
                eff.setdefault('relations', {})
                eff['relations'][k] = eff['relations'].get(k, 0) + d
            elif k in ('镇民', '青溪镇'):
                eff.setdefault('rep', {})
                eff['rep']['青溪镇'] = eff['rep'].get('青溪镇', 0) + d
            else:
                # unknown bare stat; skip
                pass
    return eff

MAP_TITLES = {
    'p1':'问根台','p3':'测灵碑','p4':'祖例','p5':'按例','p6':'除名','p7':'收玉',
    'p8':'父亲','p9':'三十两','p10':'青梅酒','p11':'山门','p12':'见雪','p13':'披风',
    'p14':'下山','p15':'山脚','p16':'青溪镇','p17':'井边','p18':'晚来',
    'c1_3':'留下','c1_5':'铜钱','c1_8':'账本','c1_9':'水鬼','c1_12':'井边',
    'c1_13':'听井','c1_16':'裂缝','c1_19':'起疑','c1_20':'老周的面','c1_21':'面',
    'c1_22':'苏晚的过去','c1_24':'坦白','c1_27':'公审','c1_31':'雨夜',
    'c1_33a':'旧宅','c1_34':'去留','c1_37':'镇口',
    'c2_1':'阿石','c2_3':'信不信','c2_6':'洪水前','c2_10':'救人',
    'c2_14':'帮不帮','c2_15':'后山','c2_17':'引气','c2_18':'藏不藏',
    'c2_19':'下山','c2_20':'陆家','c2_21':'上山','c2_23':'去留',
    'c2_25':'青崖宗','c2_27':'洗剑池','c2_28':'剑的断处','c2_29':'裴照',
    'c2_30':'问什么','c2_31':'夜谈','c2_32':'练气',
    'c3_1':'杂役第一天','c3_2':'赵砚','c3_3':'铺盖','c3_4':'阿石的伤',
    'c3_5':'裴照的符','c3_6':'断音','c3_7':'调令','c3_8':'掌门',
    'c3_9':'为什么不出手','c3_10':'夜变','c3_11':'药园',
    'c4_1':'药园夜','c4_2':'偷草的孩子','c4_3':'无字碑','c4_4':'碑里的声音',
    'c4_5':'灵草','c4_6':'阿禾的纸','c4_7':'为什么守园','c4_8':'赵砚的账',
    'c4_9':'送下山','c4_10':'碑前',
    'c5_1':'问心崖','c5_2':'雨停','c5_3':'第三问','c5_4':'筑基',
    'c5_5':'下山','c5_6':'阴影','c5_7':'见雪','c5_7a':'陆家的信','c5_8':'东边',
    'c6_1':'青溪旱','c6_1a':'老周','c6_1b':'旧宅','c6_2':'东天门','c6_2a':'见雪',
    'c6_2b':'陆承渊','c6_3':'补脉','c6_4':'追捕','c6_4b':'大比前','c6_5':'报名',
    'c7_1':'报名处','c7_1a':'散修','c7_2':'论道台','c7_2a':'四家','c7_3':'抽签',
    'c7_4':'沈青梧','c7_5':'黑手','c7_6':'金丹','c7_6a':'赛后','c7_7':'祝与白',
    'c8_1':'夜宴门外','c8_1b':'席位','c8_2':'灵脉','c8_2a':'苏晚','c8_2b':'裴照的债',
    'c8_3':'黑匣','c8_4':'一夜三选','c8_5':'后果','c8_6':'见雪','c8_7':'元婴','c8_8':'裂痕',
    'c9_1':'废墟','c9_1a':'三条路','c9_1c':'不在意','c9_2':'三选','c9_3':'道心崩',
    'c9_4':'陆玄机','c9_5':'更好的办法','c9_6':'化神门槛',
    'c10_1':'南天','c10_1b':'灯市','c10_1c':'阿萤','c10_2':'祝明烛','c10_3':'照夜城',
    'c10_4':'一夜三选','c10_5':'灰','c10_6':'萤火山','c10_7':'化神','c10_8':'西荒',
    'c11_1':'西荒','c11_1b':'坟','c11_2':'白与祝','c11_3':'残卷','c11_4':'结盟',
    'c11_5':'人间道','c11_6':'北',
    'c12_1':'北冥','c12_1b':'四家','c12_2':'大取灵','c12_3':'终局三选',
    'c12_4':'父亲','c12_5':'陆玄机','c12_6':'天幕','c12_7':'人间',
    'c13_1':'人间','c13_2':'故人','c13_5':'归处','c13_6':'别的路',
}

def parse_file(name, chapter):
    path = GAME / name
    lines = path.read_text().splitlines()
    nodes = {}
    i = 0
    while i < len(lines):
        m = re.match(r'^## (p\d+|c\d+_[0-9a-z]+|e_[a-z]+)\s*$', lines[i])
        if not m:
            i += 1
            continue
        nid = m.group(1)
        i += 1
        body = []
        while i < len(lines) and not lines[i].startswith('## '):
            body.append(lines[i])
            i += 1
        # split text / choices / next
        text_lines = []
        choices = []
        node_next = None
        node_variants = None
        node_effect = {}
        node_ending = None
        node_chapter = None
        j = 0
        while j < len(body):
            line = body[j]
            if line.strip() == '`choices:`':
                j += 1
                while j < len(body):
                    cm = re.match(r'^\d+\.\s+\*\*(.+)\*\*\s*$', body[j])
                    if cm:
                        ctext = cm.group(1).strip()
                        j += 1
                        eff = {}
                        cnext = None
                        creq = None
                        chint = None
                        cresult = None
                        while j < len(body) and not re.match(r'^\d+\.\s+\*\*', body[j]):
                            bl = body[j]
                            nm = re.search(r'`next:\s*([^`]+)`', bl)
                            if nm:
                                cnext = nm.group(1).strip()
                            for code in re.findall(r'`([^`]+)`', bl):
                                code = code.strip()
                                rm = re.match(r'require:\s*(.+)$', code)
                                if rm:
                                    creq = rm.group(1).strip()
                                    if len(creq) >= 2 and creq[0] == creq[-1] and creq[0] in "'\"":
                                        creq = creq[1:-1]
                                hm = re.match(r'hint:\s*(.+)$', code)
                                if hm:
                                    chint = hm.group(1).strip()
                                    if len(chint) >= 2 and chint[0] == chint[-1] and chint[0] in "'\"":
                                        chint = chint[1:-1]
                                rm2 = re.match(r'result:\s*(.+)$', code)
                                if rm2:
                                    cresult = rm2.group(1).strip()
                                    if len(cresult) >= 2 and cresult[0] == cresult[-1] and cresult[0] in "'\"":
                                        cresult = cresult[1:-1]
                            eff.update(parse_effect_snippets(bl))
                            j += 1
                        choice = {'text': ctext, 'next': cnext, 'effect': eff}
                        if creq:
                            choice['require'] = creq
                        if chint:
                            choice['hint'] = chint
                        if cresult:
                            choice['result'] = cresult
                        choices.append(choice)
                    else:
                        j += 1
                break
            cm = re.match(r'^`chapter:\s*(.*)`\s*$', line.strip())
            if cm:
                node_chapter = cm.group(1).strip()
                j += 1
                continue
            endm = re.match(r'^`ending:\s*(\{.*\})`\s*$', line.strip())
            if endm:
                node_ending = parse_obj(endm.group(1))
                if node_ending.get('text'):
                    node_ending['text'] = node_ending['text'].replace('\\n', '\n')
                j += 1
                continue
            vm = re.match(r'^`variants:\s*(.*)`\s*$', line.strip())
            if vm:
                node_variants = json.loads(vm.group(1))
                j += 1
                continue
            em = re.match(r'^`effect:\s*(\{.*\})`\s*$', line.strip())
            if em:
                node_effect = parse_obj(em.group(1))
                j += 1
                continue
            nm = re.search(r'`next:\s*([^`]+)`', line)
            if nm:
                node_next = nm.group(1).strip()
                j += 1
                continue
            if line.strip() == '---':
                j += 1
                continue
            text_lines.append(line)
            j += 1
        text = '\n'.join(text_lines).strip()
        text = re.sub(r'\n{3,}', '\n\n', text)
        nodes[nid] = {
            'chapter': node_chapter or chapter,
            'text': text,
        }
        if node_variants:
            nodes[nid]['variants'] = node_variants
        if node_effect:
            nodes[nid]['effect'] = node_effect
        if node_ending:
            nodes[nid]['ending'] = node_ending
        if nid in MAP_TITLES:
            nodes[nid]['mapTitle'] = MAP_TITLES[nid]
        if choices:
            nodes[nid]['choices'] = choices
        elif node_next:
            nodes[nid]['next'] = node_next
    return nodes

all_nodes = {}
for f, prefix, chapter in files:
    all_nodes.update(parse_file(f, chapter))

EXTRA_NODE_EFFECTS = {
    'p1': {'items': {'铜钱': 1}},
    'p7': {'flags': ['玉牌被收']},
    'p9': {'items': {'下界令牌': 1}},
    'p12': {'flags': ['见过·陆见雪']},
    'c1_1': {'flags': ['见过·苏晚', '见过·老周']},
    'c2_1': {'flags': ['见过·阿石']},
    'c2_12': {'flags': ['见过·沈青梧']},
    'c2_29': {'flags': ['见过·裴照']},
    'c4_2': {'flags': ['见过·阿禾']},
    'c5_4': {'realm': '筑基'},
    'c6_2b': {'flags': ['见过·陆承渊']},
    'c6_3a5': {'flags': ['欠见雪', '陆家追捕', '通缉·急', '见雪递消息']},
    'c6_3b1': {'flags': ['父亲没拦']},
    'c6_3b2': {'flags': ['旧宅被拆']},
    'c6_3b5': {'flags': ['陆家追捕', '通缉·最重']},
    'c6_3c5': {'flags': ['欠见雪', '陆家追捕', '通缉·内应']},
    'c7_2a': {'flags': ['见过·陆见渊', '见过·祝明烛', '见过·白衡', '见过·玄微']},
    'c7_5b2': {'flags': ['沈青梧伤']},
    'c7_6': {'realm': '金丹', '修为': 10, 'flags': ['陆家认出']},
    'c7_6a': {'flags': ['祝氏注意', '白氏注意']},
    'c2_17': {'realm': '引气', '修为': 5},
}
for nid, eff in EXTRA_NODE_EFFECTS.items():
    if nid in all_nodes:
        all_nodes[nid]['effect'] = eff



all_nodes['e_ch4'] = {
    'chapter': '第四章 · 药园',
    'ending': {
        'type': 'chapter',
        'title': '无名碑',
        'label': '第四章 · 完',
        'rank': '未完待续',
        'text': '药园的碑还在后墙下。\n\n你守了一夜，碑上还是没有字。\n\n掌门说，下一关不在药园，在问心崖。\n\n第四章到这里。\n\n第五章《问心》，从碑下的那点声音开始。',
        'comment': '他第一次听见“观微”，也第一次看见一个凡人留下的路。',
        'next': 'c5_1',
    },
}

all_nodes['e_ch5'] = {
    'chapter': '第五章 · 问心',
    'ending': {
        'type': 'chapter',
        'title': '问根',
        'label': '第五章 · 完',
        'rank': '未完待续',
        'text': '问心崖上的雨停了。\n\n你从井里出来，已经是筑基。沈青梧把剑收回鞘里，陆见雪站在山门外。\n\n东天的问根复典，青溪的灵脉，两封信都在你怀里。\n\n第五章到这里。\n\n第六章《归家》，从青溪的第一场旱开始。',
        'comment': '他选了自己认的所执，也第一次知道它会带来什么。',
        'next': 'c6_1',
    },
}

all_nodes['e_ch6'] = {
    'chapter': '第六章 · 归家',
    'ending': {
        'type': 'chapter',
        'title': '大比',
        'label': '第六章 · 完',
        'rank': '未完待续',
        'text': '陆家的追捕令贴在城门上。\n\n旧宅、祭台、补脉令，都留在身后。\n\n三天后，东天的大比开始报名。\n\n第六章到这里。\n\n第七章《大比》，从报名处的那张纸开始。',
        'comment': '他第一次从家里逃出来，也第一次知道自己欠了谁。',
        'next': 'c7_1',
    },
}

all_nodes['e_ch7'] = {
    'chapter': '第七章 · 大比',
    'ending': {
        'type': 'chapter',
        'title': '夜宴',
        'label': '第七章 · 完',
        'rank': '未完待续',
        'text': '四家论道台散了。\n\n陆家的追捕令还在城门上，南天的灯、西天的铜印、北天的梦，都留了一张帖子。\n\n第七章到这里。\n\n第八章《夜宴》，从四家盟会的那杯酒开始。',
        'comment': '他第一次以“没有根的人”被四家看见。',
        'next': 'c8_1',
    },
}

all_nodes['e_ch8'] = {
    'chapter': '第八章 · 夜宴',
    'ending': {
        'type': 'chapter',
        'title': '裂痕',
        'label': '第八章 · 完',
        'rank': '未完待续',
        'text': '陆家的夜宴散了。\n\n青崖宗的灵脉契在白氏手里，苏晚知道了你是修士，裴照的腿没有了，见雪的亲事悬着。\n\n你站在东天城门外，已经是元婴。\n\n第八章到这里。\n\n第九章《裂痕》，从青溪来的第一封信开始。',
        'comment': '他第一次为了一个人，把整盘局掀了。',
        'next': 'c9_1',
    },
}

all_nodes['e_ch9'] = {
    'chapter': '第九章 · 裂痕',
    'ending': {
        'type': 'chapter',
        'title': '南疆',
        'label': '第九章 · 完',
        'rank': '未完待续',
        'text': '青崖宗的废墟在东天边境。\n\n苏晚回了青溪，沈青梧的剑折了，陆承渊说没有别的办法，陆玄机在茶棚里等你看一盏灯。\n\n你往南走。化神的门槛就在前面。\n\n第九章到这里。\n\n第十章《南疆》，从山里那盏灯开始。',
        'comment': '他第一次承认：自己不是不在意，只是不敢承认。',
        'next': 'c10_1',
    },
}

all_nodes['e_ch10'] = {
    'chapter': '第十章 · 南疆',
    'ending': {
        'type': 'chapter',
        'title': '西荒',
        'label': '第十章 · 完',
        'rank': '未完待续',
        'text': '照夜城的灰还在南天。\n\n阿萤留在萤火山，或者跟着你。铜钱花了，或者还在怀里。\n\n你已经化神。下一站是西荒的无字碑林。\n\n第十章到这里。\n\n第十一章《西荒》，从一块没有字的碑开始。',
        'comment': '他第一次看见“取灵”的全貌，也第一次知道铜钱能买回一个人。',
        'next': 'c11_1',
    },
}

all_nodes['e_ch11'] = {
    'chapter': '第十一章 · 西荒',
    'ending': {
        'type': 'chapter',
        'title': '北冥',
        'label': '第十一章 · 完',
        'rank': '未完待续',
        'text': '无字碑林在西荒。\n\n你拿到了残卷，或者把碑文拓给了四家，或者把它烧了。\n\n人间道在你心里有了形状。你已经炼虚。\n\n第十一章到这里。\n\n第十二章《北冥》，从天幕下第一声号角开始。',
        'comment': '他第一次知道：仙凡一体，不是让凡人上来，是让修仙的人记得自己也是人。',
        'next': 'c12_1',
    },
}

all_nodes['e_ch12'] = {
    'chapter': '第十二章 · 北冥',
    'ending': {
        'type': 'chapter',
        'title': '人间',
        'label': '第十二章 · 完',
        'rank': '未完待续',
        'text': '天幕停在北天。\n\n城活了，或者伤了；阵断了，或者还在；陆玄机死了，废了，或者坐化了。\n\n你走下旧阶梯，往南走。青溪在南边。\n\n第十二章到这里。\n\n第十三章《人间》，从青溪的第一场雨开始。',
        'comment': '他第一次没有赢得很漂亮，但还是把天幕撑住了。',
        'next': 'c13_1',
    },
}

# clean empty effect objects
for n in all_nodes.values():
    for c in n.get('choices', []):
        if c['effect'] == {}:
            del c['effect']

story = {
    'meta': {
        'title': '人间问道',
        'subtitle': '三千世界，四方天地。他是陆家除名的弃子。',
        'tagline': '修仙 · 问心 · 人间烟火',
        'version': '0.1',
        'seal': '问',
        'realm': '凡人',
        'age': 19,
        'theme': 'paper',
        'startLabel': '入 山',
        'pathMode': 'sample',
        'pathSamples': 5000,
        'saveAliases': {
            'flags': {'见过·陆玄机': '见过·陆承渊'},
            'relations': {'陆玄机': '陆承渊'},
        },
        'records': {
            'friends': [
                {'name': '苏晚', 'require': "has('见过·苏晚') && rel('苏晚')>=8", 'text': '晚来酒肆还开着。她会老，你不会。她从来不问这件事。'},
                {'name': '苏晚', 'require': "has('苏晚恨')", 'text': '她回了青溪。她没有原谅你，也没有关门。'},
                {'name': '苏晚', 'require': "has('苏晚心冷')", 'text': '她还在青溪。她不再问你为什么。'},
                {'name': '苏晚', 'require': "has('见过·苏晚')", 'text': '晚来酒肆。她给你留了一碗饭，没有留话。'},
                {'name': '沈青梧', 'require': "has('见过·沈青梧') && rel('沈青梧')>=8", 'text': '青崖宗重建了。后山有一间屋，门没有锁。'},
                {'name': '沈青梧', 'require': "has('剑折')", 'text': '她的旧剑断了。新剑还没有名字。'},
                {'name': '沈青梧', 'require': "has('青崖宗重建')", 'text': '她重建了青崖宗。弟子不多，山门很干净。'},
                {'name': '沈青梧', 'require': "has('见过·沈青梧')", 'text': '她还在青崖宗。剑声还是那么直。'},
                {'name': '阿萤', 'require': "has('见过·阿萤') && rel('阿萤')>=8 && has('阿萤自选')", 'text': '她做了萤火山山主。她每百年来看你一次。'},
                {'name': '阿萤', 'require': "has('阿萤走')", 'text': '她跟着你。她学会了说人话。'},
                {'name': '阿萤', 'require': "has('阿萤留')", 'text': '她留在萤火山。她给你留了一盏灯。'},
                {'name': '阿萤', 'require': "has('赎阿萤')", 'text': '你用铜钱赎了她。她记得那枚铜钱。'},
                {'name': '阿萤', 'require': "has('见过·阿萤')", 'text': '她还记得灯市。她不再提笼子。'},
                {'name': '裴照', 'require': "has('裴照死')", 'text': '他死在东天。墓碑是苏晚立的。'},
                {'name': '裴照', 'require': "has('裴照活') && rel('裴照')>=8", 'text': '他开了间小铺子。招牌菜很难吃，房永远不收钱。'},
                {'name': '裴照', 'require': "has('裴照活')", 'text': '他活着。腿没有了，嘴还是那么贫。'},
                {'name': '裴照', 'require': "has('裴照残')", 'text': '他在城西。拐靠在柜台后面。'},
                {'name': '裴照', 'require': "has('见过·裴照')", 'text': '他还在做买卖。谁的钱都赚，唯独不卖朋友。'},
                {'name': '陆见雪', 'require': "has('见雪掌权')", 'text': '她做了陆家家主。她废了取灵旧规。'},
                {'name': '陆见雪', 'require': "has('见雪逃')", 'text': '她从陆家跑出来。她没有回头。'},
                {'name': '陆见雪', 'require': "has('见雪自选')", 'text': '她自己选了那条路。她穿着陆家的白。'},
                {'name': '陆见雪', 'require': "has('见过·陆见雪')", 'text': '她还是陆家的女儿。她学会了不叫你哥。'},
                {'name': '老周', 'require': "has('老周死')", 'text': '他走了。葬礼上，苏晚把一碗热面放在碑前。'},
                {'name': '老周', 'require': "has('见过·老周')", 'text': '他还在晚来酒肆。腿不好，账算得很快。'},
                {'name': '祝明烛', 'require': "has('与祝氏结盟')", 'text': '她成了祝氏的新主。灯还亮着。'},
                {'name': '祝明烛', 'require': "has('祝氏敌')", 'text': '祝氏在追你。她提着灯，走在最前面。'},
                {'name': '祝明烛', 'require': "has('见过·祝明烛')", 'text': '她还在南天。灯一盏一盏亮着。'},
                {'name': '白衡', 'require': "has('与白氏结盟')", 'text': '白氏和你签了契。他叫你名字的时候，像在叫一件货。'},
                {'name': '白衡', 'require': "has('见过·白衡')", 'text': '他还在西天。铜印翻来翻去。'},
            ],
            'enemies': [
                {'name': '陆承渊', 'require': "has('父亲死')", 'text': '他死了。没有闭眼。'},
                {'name': '陆承渊', 'require': "has('父亲自选')", 'text': '他走进祖地，没有再出来。'},
                {'name': '陆承渊', 'require': "has('父亲活')", 'text': '他活着。没有再娶，也没有再取灵。'},
                {'name': '陆承渊', 'require': "has('见过·陆承渊')", 'text': '他还是陆家的家主。他信他的规矩。'},
                {'name': '陆玄机', 'require': "has('陆玄机死')", 'text': '他死了。天幕记着他最后一句话。'},
                {'name': '陆玄机', 'require': "has('陆玄机废')", 'text': '他废了。活着，但不能再碰天幕。'},
                {'name': '陆玄机', 'require': "has('陆玄机新路')", 'text': '他坐化了。残卷留在手边。'},
                {'name': '陆玄机', 'require': "has('见过·陆玄机')", 'text': '他还在天幕下。茶是温的。'},
                {'name': '陆见渊', 'require': "has('见过·陆见渊')", 'text': '他还在守陆家的规矩。'},
            ],
        },
        'zhiSeeds': {
            '执雨': ['抹碑', '问井', '听雨', '修屋顶', '看过旧宅', '听水', '问口诀', '问药园', '告诉断处', '听不下去', '听碑', '因为安静', '心关·雨·会', '听雨·筑基', '看井', '问听雨', '看青溪', '给老周灵草', '问旱情', '看四家', '只救人', '青崖宗被抵', '先看青溪', '回青溪', '承认代价', '看灯', '问阿萤名字', '给阿萤灯', '赎阿萤', '阿萤自选', '教阿萤', '看茶碗', '毁残卷', '谁都不信', '先救城', '父亲自选'],
            '执人': ['托酒', '问过坟', '坦白', '帮苏晚', '一起找孩子', '买下旧宅', '问苏晚过去', '问阿石', '替阿石顶', '给阿石换药', '给阿石符', '问为什么练剑', '不想你一个人', '叫沈青梧', '留洗剑池', '让阿石别出头', '瞒阿禾', '阿禾帮工', '给阿禾灵草', '因为阿禾', '保阿禾', '送阿禾', '留阿禾', '心关·救·救', '问护法', '问见雪', '接信', '问沈青梧去', '问筑基', '找苏晚', '问补脉', '问见雪帮', '问见雪为什么', '欠见雪', '等见雪', '看沈', '先看沈', '提醒沈', '救沈·暴露', '借手救', '找裴照', '替裴照还', '问裴照债', '救苏晚', '解释苏晚', '让苏晚走', '见雪逃', '给见雪酒', '先看青溪', '见苏晚', '见老周', '问阿萤名字', '给阿萤灯', '赎阿萤', '阿萤走', '教阿萤', '问阿萤去哪', '问白氏契', '问祝氏火', '见雪掌权', '见雪留', '裴照活'],
            '执剑': ['作证', '修井', '先救孩子', '救青崖宗弟子', '先验伤', '当众拆穿赵砚', '泼赵砚', '记赵砚令牌', '替阿石顶', '告诉断处', '听不下去', '主动去药园', '夜去药园', '先找赵砚', '亮赵砚令牌', '交账本', '替阿禾顶药园', '让阿禾告', '心关·救·救', '问心关', '听雨·筑基', '正门逃', '进旧宅', '看匾', '露一手', '看陆见渊', '先拿证据', '不解释苏晚', '看沈', '找沈青梧', '进废墟', '看断剑', '答有', '救灵源', '问祝取灵', '公开残卷', '与白氏结盟', '先断阵', '先杀陆玄机', '父亲死'],
            '执诺': ['多谢成全', '托酒', '留下', '让见雪回去', '去药园', '主动去药园', '用身份换消息', '问宗门债', '给阿石符', '报阿禾', '交灵草', '交账本', '送阿禾', '心关·救·看是谁', '回东天', '接信', '问青溪灵脉', '进陆家', '问复典', '叫父亲', '只救人', '借手救', '替裴照还', '让裴照去', '见雪自选', '见雪', '见父亲', '救灵源', '阿萤自选', '与祝氏结盟', '先断阵', '父亲活', '陆玄机新路'],
            '无执': ['沉默', '没回头', '没管', '想走', '问山', '没去旧宅', '懒得理赵砚', '让阿石自己', '让阿石去', '说听不清', '出手要还', '不碰碑', '不管阿禾', '什么都不做', '因为钱', '不问阿禾', '心关·雨·不会', '心关·救·不救', '不接信', '不问筑基', '直接去东天', '不问青溪', '不叫父亲', '让见雪别管·陆家', '让见雪别管·祭台', '让见雪别管·旧宅', '懒得争', '不救沈', '走', '不替裴照还', '不管见雪', '不承认代价', '不答', '没赎阿萤', '没理阿萤', '天幕危'],
        },
    },
    'stats': [
        {'key': '修为', 'init': 0, 'min': 0, 'max': 100, 'color': '#7fa88f'},
        {'key': '道心', 'init': 50, 'min': 0, 'max': 100, 'color': '#d3b073'},
        {'key': '灵石', 'init': 0, 'min': 0, 'max': 9999, 'color': '#a9906a', 'bar': False},
    ],
    'characters': [
        {'key': '苏晚', 'meet': '见过·苏晚'},
        {'key': '老周', 'meet': '见过·老周'},
        {'key': '陆见雪', 'meet': '见过·陆见雪'},
        {'key': '沈青梧', 'meet': '见过·沈青梧'},
        {'key': '阿石', 'meet': '见过·阿石'},
        {'key': '裴照', 'meet': '见过·裴照'},
        {'key': '阿禾', 'meet': '见过·阿禾'},
        {'key': '陆承渊', 'meet': '见过·陆承渊'},
        {'key': '陆见渊', 'meet': '见过·陆见渊'},
        {'key': '祝明烛', 'meet': '见过·祝明烛'},
        {'key': '白衡', 'meet': '见过·白衡'},
        {'key': '玄微', 'meet': '见过·玄微'},
        {'key': '阿萤', 'meet': '见过·阿萤'},
        {'key': '陆玄机', 'meet': '见过·陆玄机'},
    ],
    'start': 'p1',
    'nodes': all_nodes,
}

# emit JS manually (template strings, JSON for effects)
def obj_js(o):
    if isinstance(o, dict):
        return '{' + ', '.join(f"{k}: {obj_js(v)}" for k, v in o.items()) + '}'
    if isinstance(o, list):
        return '[' + ', '.join(obj_js(v) for v in o) + ']'
    if isinstance(o, str):
        return js(o)
    if isinstance(o, bool):
        return 'true' if o else 'false'
    return str(o)

out = []
out.append('// 自动生成，不要手改。')
out.append('// 源文件：PROLOGUE-DRAFT.md / CHAPTER-01-DRAFT.md / CHAPTER-02-DRAFT.md')
out.append('// 生成：npm run gen:renjian（python3 tools/convert-renjian.py）')
out.append('const STORY = {')
out.append('  meta: ' + obj_js(story['meta']) + ',')
out.append('  stats: ' + obj_js(story['stats']) + ',')
out.append('  characters: ' + obj_js(story['characters']) + ',')
out.append("  start: 'p1',")
out.append('  nodes: {')
for nid, n in all_nodes.items():
    out.append(f'    {nid}: {{')
    out.append('      chapter: ' + js(n.get('chapter', '')) + ',')
    if 'mapTitle' in n:
        out.append('      mapTitle: ' + js(n['mapTitle']) + ',')
    if 'text' in n:
        out.append('      text: `' + n['text'].replace('`', '\\`').replace('${', '\\${') + '`,')
    if 'effect' in n:
        out.append('      effect: ' + obj_js(n['effect']) + ',')
    if 'variants' in n:
        out.append('      variants: ' + obj_js(n['variants']) + ',')
    if 'next' in n:
        out.append('      next: ' + js(n['next']) + ',')
    if 'choices' in n:
        out.append('      choices: [')
        for c in n['choices']:
            parts = ['text: ' + js(c['text'])]
            if c.get('next'):
                parts.append('next: ' + js(c['next']))
            if c.get('require'):
                parts.append('require: ' + js(c['require']))
            if c.get('hint'):
                parts.append('hint: ' + js(c['hint']))
            if c.get('result'):
                parts.append('result: ' + js(c['result']))
            if c.get('effect'):
                parts.append('effect: ' + obj_js(c['effect']))
            out.append('        { ' + ', '.join(parts) + ' },')
        out.append('      ],')
    if 'ending' in n:
        out.append('      ending: ' + obj_js(n['ending']) + ',')
    out.append('    },')
out.append('  },')
out.append('};')

Path(GAME / 'story.js').write_text('\n'.join(out) + '\n')
print('nodes', len(all_nodes))
print('choices', sum(len(n.get('choices', [])) for n in all_nodes.values()))
