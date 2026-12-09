// 动物世界的资料：物种、生境（生物群系）、动物之间的信号。
// 服务器（worker 的 WorldObject）和网页（yuanens.com/games/rules/）共用这一份：改了要运行 node tools/copy-rules.js
//
// 信号按动物学里常说的几类传播途径整理：
//   声音（鸣唱、求偶吼叫、警报、联络、嚎叫、次声）传得远，天敌也听得见；
//   视觉（求偶炫耀、警戒色、举尾示警、变色、发光）要看得见，近一些；
//   化学（气味标记、性信息素、报警信息素、踪迹信息素）会留在原地一段时间，天敌一般闻不到；
//   振动（跺脚、敲击、蛛网和地面的振动、水面波纹）贴着地面或水面传；
//   触觉（理毛、触碰）要挨在一起；电（电鱼）只在水里近距离。
// kind：attract 吸引异性、alarm 警告同伴有天敌、contact 告诉同伴自己在哪、food 告诉同伴哪里有吃的、
//       deter 吓退天敌或同性对手、bond 拉近关系（求偶时加分）。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AnimalsData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SIGNALS = {
    song: { name: '鸣唱', mod: 'sound', kind: 'attract', range: 120, desc: '唱出一段歌，告诉附近的异性「我在这儿，身体很好」，同性听了知道这里有主。鸟、蛙、蝉、长臂猿都这样。' },
    call: { name: '求偶叫声', mod: 'sound', kind: 'attract', range: 150, desc: '大声吼叫或鸣叫，召唤远处的异性。声音越洪亮越有吸引力，可天敌也听得见。' },
    display: { name: '求偶炫耀', mod: 'visual', kind: 'bond', range: 25, desc: '在异性面前展示羽毛、角、舞步或身体，就像孔雀开屏。要离得近、对方看得见，能大大提高求偶成功的机会。' },
    phero: { name: '性信息素', mod: 'chem', kind: 'attract', range: 300, linger: 90, desc: '散发一种只有同类闻得到的气味，能把几百米外的异性引过来，天敌闻不到。蛾子、蜜蜂、蝗虫靠它找对象。' },
    scent: { name: '气味标记', mod: 'chem', kind: 'attract', range: 12, linger: 240, desc: '用尿液、粪便或腺体在原地留下气味，几分钟内路过的同类都能闻出你是公是母、在不在发情期。' },
    howl: { name: '嚎叫', mod: 'sound', kind: 'contact', range: 300, desc: '拉长声音嚎叫，让走散的同伴知道你在哪，也向别的群宣示领地。狼、吼猴都会。' },
    contact: { name: '联络叫声', mod: 'sound', kind: 'contact', range: 90, desc: '轻声叫唤，让同伴知道你的位置，群居的动物靠它不走散。' },
    rumble: { name: '次声低鸣', mod: 'sound', kind: 'contact', range: 450, desc: '发出人耳几乎听不见的低沉声音，能传好几公里，象和鲸靠它联系远处的同伴、召唤异性。天敌一般听不到。', quiet: true },
    alarm: { name: '警报叫声', mod: 'sound', kind: 'alarm', range: 90, desc: '看见天敌时尖叫示警，附近的同伴会马上逃开。别的动物也听得懂这种警报，会跟着警惕。' },
    alarmS: { name: '报警信息素', mod: 'chem', kind: 'alarm', range: 25, linger: 40, desc: '受惊或受伤时放出一股气味，闻到的同类立刻逃散或进入战斗状态。蚂蚁、蜜蜂、鱼群都有。' },
    flag: { name: '举尾示警', mod: 'visual', kind: 'alarm', range: 45, desc: '把尾巴或臀部的白斑亮出来，看见的同伴就知道有危险，一起跑。白尾鹿、瞪羚、兔子都这样。' },
    thump: { name: '跺脚示警', mod: 'vib', kind: 'alarm', range: 40, desc: '用后脚重重跺地，地面的振动告诉附近的同伴快躲起来。兔子、袋鼠常用。', quiet: true },
    food: { name: '食物叫声', mod: 'sound', kind: 'food', range: 80, desc: '找到吃的时召唤同伴来分享，同伴会知道是哪个方向。鸡、乌鸦、黑猩猩都会。' },
    dance: { name: '摇摆舞', mod: 'touch', kind: 'food', range: 8, desc: '蜜蜂回巢后跳「8」字舞，舞的方向和时长告诉同伴花在哪儿、有多远。只有贴在身边的同伴能读懂。' },
    trail: { name: '踪迹信息素', mod: 'chem', kind: 'food', range: 40, linger: 120, desc: '从食物到家一路留下气味，同伴顺着气味就能找到吃的。蚂蚁排成长队就是靠它。' },
    threat: { name: '威吓', mod: 'visual', kind: 'deter', range: 25, desc: '竖毛、张嘴、低吼、把身子撑大，让天敌或对手觉得你不好惹。对和你差不多大或比你小的天敌最管用。' },
    warn: { name: '警戒色展示', mod: 'visual', kind: 'deter', range: 20, desc: '亮出鲜艳的颜色或怪声（响尾蛇摇尾、臭鼬翘尾），提醒天敌「我有毒、我会喷臭气」。天敌一般会知难而退。' },
    groom: { name: '理毛触碰', mod: 'touch', kind: 'bond', range: 3, desc: '帮对方理毛、蹭一蹭、碰碰鼻子，拉近关系。求偶前这样做更容易成功。' },
    drum: { name: '敲击', mod: 'vib', kind: 'attract', range: 150, desc: '用嘴、脚或胸口敲出有节奏的声音，宣示领地、吸引异性。啄木鸟敲树、大猩猩捶胸、松鸡拍翅都是。' },
    vib: { name: '振动信号', mod: 'vib', kind: 'attract', range: 30, desc: '拨动蛛网、拍打水面或地面，用振动和同类说话，求偶时用来表明「我是同类，不是猎物」。', quiet: true },
    light: { name: '发光', mod: 'light', kind: 'attract', range: 60, desc: '身体发出冷光，一闪一闪地召唤异性。萤火虫每种都有自己的闪光节奏，深海动物也会。夜里看得最清楚。' },
    color: { name: '变色', mod: 'visual', kind: 'bond', range: 15, desc: '迅速变换体色和花纹，向异性求爱或向对手示威。乌贼、章鱼、变色龙的绝技。' },
    elec: { name: '电信号', mod: 'elec', kind: 'attract', range: 15, desc: '放出微弱的电场，在浑水里也能认出同类、求偶。电鳗、象鼻鱼都会。', quiet: true },
  };
  // 信号的传播途径：天敌能不能顺着它找到你
  const MODS = {
    sound: { name: '声音', eavesdrop: 0.8 },
    visual: { name: '视觉', eavesdrop: 0.6 },
    light: { name: '光', eavesdrop: 0.7 },
    chem: { name: '气味', eavesdrop: 0 },
    vib: { name: '振动', eavesdrop: 0.3 },
    touch: { name: '触觉', eavesdrop: 0 },
    elec: { name: '电', eavesdrop: 0 },
  };

  // 生境：地图上选一个点，按经纬度判断属于哪一种
  const BIOMES = {
    rain: { name: '热带雨林', ground: '#3f6b2f', sky: '#bfe3d0', food: { leaf: 30, fruit: 22, flower: 12, bug: 20, grass: 6 }, ponds: 5 },
    sav: { name: '热带稀树草原', ground: '#b9a35a', sky: '#f2dfb0', food: { grass: 40, leaf: 10, fruit: 4, flower: 8, bug: 16 }, ponds: 4 },
    des: { name: '沙漠', ground: '#d9c08a', sky: '#f6e6c2', food: { grass: 12, flower: 8, fruit: 4, bug: 18 }, ponds: 2 },
    tf: { name: '温带森林', ground: '#5d7f3b', sky: '#cfe2ee', food: { leaf: 26, fruit: 14, grass: 16, flower: 12, bug: 18 }, ponds: 5 },
    gr: { name: '温带草原', ground: '#a3ad5b', sky: '#d8e8f2', food: { grass: 46, flower: 14, bug: 18 }, ponds: 4 },
    tai: { name: '针叶林', ground: '#4f6340', sky: '#d3dee6', food: { leaf: 24, grass: 18, fruit: 10, bug: 14, flower: 4 }, ponds: 6 },
    tun: { name: '苔原冰原', ground: '#c9cdc4', sky: '#e7eef3', food: { grass: 30, flower: 8, bug: 10 }, ponds: 5 },
    mtn: { name: '高山', ground: '#8a8f78', sky: '#d6e3f0', food: { grass: 30, leaf: 12, flower: 12, bug: 12 }, ponds: 3 },
    sea: { name: '海洋', ground: '#a9a487', sky: '#5b9bc4', water: true, food: { plankton: 50, bug: 22, grass: 14 }, ponds: 0 },
    wet: { name: '湿地河湖', ground: '#6d8a46', sky: '#d5e7e4', food: { grass: 26, plankton: 26, bug: 22, leaf: 8, flower: 8, fruit: 4 }, ponds: 3, river: true },
  };
  // 食物的叫法（海里的 bug 是贝类和小虾，grass 是海草）
  const FOOD = {
    grass: { name: '草', sea: '海草' }, leaf: { name: '树叶' }, fruit: { name: '果子' }, flower: { name: '花蜜' },
    bug: { name: '小虫', sea: '贝类' }, plankton: { name: '浮游生物' }, carrion: { name: '尸体' }, water: { name: '水' },
  };
  const ZONES = { af: '非洲', eu: '欧洲', as: '亚洲', na: '北美洲', sa: '南美洲', oc: '大洋洲', an: '南极洲' };
  const CLASSES = { m: '哺乳动物', b: '鸟', r: '爬行动物', a: '两栖动物', f: '鱼', i: '昆虫和蛛形类', o: '软体和甲壳动物' };
  // 食性：H 吃草吃叶、F 吃果、N 吃花蜜、I 吃虫、P 滤食浮游生物、C 吃肉、S 食腐、O 杂食
  const DIETS = {
    H: { name: '植食', eats: ['grass', 'leaf', 'fruit'] },
    F: { name: '果食', eats: ['fruit', 'flower'] },
    N: { name: '吸食花蜜', eats: ['flower'] },
    I: { name: '吃虫子', eats: ['bug'] },
    P: { name: '滤食浮游生物', eats: ['plankton'] },
    C: { name: '肉食', eats: ['carrion'] },
    S: { name: '食腐', eats: ['carrion'] },
    O: { name: '杂食', eats: ['fruit', 'bug', 'grass', 'plankton', 'carrion'] },
  };
  const MOVES = { w: '走', f: '飞', s: '游', a: '能走能游' };
  const SOCIAL = { s: '独居', p: '成对生活', g: '群居', c: '社会性群体' };
  // 夜里活动的物种：夜里看得远，白天差一些
  const NOCTURNAL = 'bat fruitbat owl hedgehog badger firefly kiwi hyena gecko silkmoth cricket scorpion tarantula armadillo porcupine skunk tasdevil wombat electriceel catfish anglerfish toad frog salamander mouse pangolin aardvark platypus echidna'.split(' ');

  // 一行一种：key|名字|类|体型 1–6|食性|移动|生境|大洲（* 全世界）|社会|信号|颜色|寿命（分钟）|速度（米/秒）
  const RAW = `
lion|狮子|m|5|C|w|sav|af|g|call,scent,threat,groom|#c8a050|50|14
tiger|老虎|m|5|C|w|rain,tf,tai|as|s|scent,call,threat|#d9822b|50|15
leopard|豹|m|4|C|w|sav,rain,tf|af,as|s|scent,call,threat|#d8b060|45|16
cheetah|猎豹|m|4|C|w|sav|af|s|scent,contact,threat|#e0b870|40|24
snowleopard|雪豹|m|4|C|w|mtn|as|s|scent,call|#cfcfc8|45|14
jaguar|美洲豹|m|5|C|a|rain|sa|s|scent,call,threat|#c99a3a|48|14
puma|美洲狮|m|4|C|w|mtn,tf,des|na,sa|s|scent,call|#b08a5a|45|15
lynx|猞猁|m|3|C|w|tai,tf|eu,as,na|s|scent,call|#a08a6a|40|13
wolf|狼|m|4|C|w|tai,tf,gr,tun|eu,as,na|g|howl,scent,threat,groom|#808080|45|13
arcticfox|北极狐|m|3|O|w|tun|eu,as,na|s|scent,call,alarm|#f0f0f0|32|11
redfox|赤狐|m|3|O|w|tf,gr,tai|eu,as,na|s|scent,call|#c8642c|32|12
fennec|耳廓狐|m|2|O|w|des|af|s|scent,call,alarm|#e8cf9a|28|10
coyote|郊狼|m|3|O|w|gr,des|na|g|howl,scent|#a08060|35|13
hyena|斑鬣狗|m|4|S|w|sav|af|g|call,scent,groom,threat|#9a8a60|45|12
wilddog|非洲野犬|m|3|C|w|sav|af|g|contact,scent,groom|#8a7050|38|15
dhole|豺|m|3|C|w|tf,mtn|as|g|contact,scent|#b05a30|38|14
brownbear|棕熊|m|5|O|a|tai,tf,mtn|eu,as,na|s|scent,threat,call|#7a5030|55|11
polarbear|北极熊|m|5|C|a|tun|eu,as,na|s|scent,threat|#f4f2ea|55|9
blackbear|黑熊|m|5|O|w|tf|as,na|s|scent,threat|#2a2a2a|50|10
panda|大熊猫|m|5|H|w|mtn|as|s|scent,call|#f4f4f4|50|5
redpanda|小熊猫|m|2|O|w|mtn|as|s|scent,threat|#b8501c|30|6
elephant|非洲象|m|6|H|w|sav,rain|af|g|rumble,call,groom,contact|#8a8a86|60|8
asianelephant|亚洲象|m|6|H|w|rain,tf|as|g|rumble,call,groom|#7a7a76|60|8
rhino|犀牛|m|6|H|w|sav|af|s|scent,threat|#8c8678|58|9
hippo|河马|m|6|H|a|sav,wet|af|g|call,scent,threat|#7a6a70|58|7
giraffe|长颈鹿|m|6|H|w|sav|af|g|groom,contact,display|#d8a050|55|10
zebra|斑马|m|5|H|w|sav|af|g|alarm,contact,call|#e8e8e8|45|13
wildebeest|角马|m|5|H|w|sav|af|g|call,alarm,contact|#6a6050|45|13
gazelle|瞪羚|m|3|H|w|sav,des|af,as|g|flag,alarm,display|#c89a60|32|18
impala|黑斑羚|m|4|H|w|sav|af|g|alarm,flag,call|#b07840|35|17
buffalo|非洲水牛|m|5|H|w|sav|af|g|call,threat,contact|#3a3530|50|11
warthog|疣猪|m|4|O|w|sav|af|g|flag,scent,threat|#8a6a5a|35|11
meerkat|狐獴|m|2|I|w|des,sav|af|g|alarm,contact,food|#c8a878|25|8
aardvark|土豚|m|4|I|w|sav|af|s|scent|#9a8070|38|6
chimp|黑猩猩|m|4|O|w|rain|af|g|food,alarm,groom,call,drum|#3a3028|55|9
gorilla|大猩猩|m|5|H|w|rain|af|g|drum,groom,threat,contact|#2a2a2a|58|7
orangutan|猩猩|m|5|F|w|rain|as|s|call,threat|#b0501c|55|5
gibbon|长臂猿|m|3|F|w|rain|as|p|song,alarm|#6a5a4a|40|8
goldenmonkey|川金丝猴|m|3|H|w|mtn,tf|as|g|contact,alarm,groom|#d89a30|38|7
macaque|猕猴|m|3|O|w|tf,mtn|as|g|alarm,groom,food,threat|#a08a70|38|8
howler|吼猴|m|3|H|w|rain|sa|g|howl,contact|#5a3a20|38|6
capuchin|卷尾猴|m|2|O|w|rain|sa|g|alarm,food,groom|#6a4a30|35|8
lemur|环尾狐猴|m|2|O|w|rain|af|g|scent,alarm,groom|#9a9a98|30|7
sloth|树懒|m|3|H|w|rain|sa|s|call|#8a7a5a|40|1.5
anteater|大食蚁兽|m|4|I|w|sav,rain|sa|s|scent,threat|#6a5a48|40|6
armadillo|犰狳|m|2|I|w|sav,gr,rain|sa,na|s|scent|#8a7a68|30|6
capybara|水豚|m|4|H|a|wet,rain|sa|g|contact,alarm,scent|#8a6440|38|9
tapir|貘|m|5|H|a|rain|sa,as|s|call,scent|#3a3a3a|48|8
guanaco|原驼|m|5|H|w|mtn,gr|sa|g|alarm,call|#c09060|45|13
kangaroo|红袋鼠|m|5|H|w|sav,des,gr|oc|g|thump,contact,alarm|#b0603a|45|15
koala|考拉|m|3|H|w|tf|oc|s|call,scent|#9a9a9a|38|3
wombat|袋熊|m|3|H|w|tf,gr|oc|s|scent|#7a6a5a|38|5
platypus|鸭嘴兽|m|2|I|a|wet|oc|s|scent,vib|#6a4a30|32|4
tasdevil|袋獾|m|3|S|w|tf|oc|s|call,scent,threat|#2a2020|32|8
echidna|针鼹|m|2|I|w|tf,des|oc|s|scent|#6a5a50|32|3
dingo|澳洲野犬|m|3|C|w|des,sav,gr|oc|g|howl,scent|#d09a60|36|14
rabbit|野兔|m|2|H|w|gr,tf,des|eu,as,na,af|s|thump,flag,scent|#a08a70|22|15
pika|鼠兔|m|1|H|w|mtn|as|g|alarm,call|#a09080|20|6
marmot|旱獭|m|2|H|w|mtn,gr|as,eu,na|g|alarm,scent|#8a6a48|30|6
prairiedog|草原犬鼠|m|2|H|w|gr|na|g|alarm,contact,groom|#b09068|25|6
squirrel|松鼠|m|1|O|w|tf,tai|eu,as,na|s|alarm,flag,call|#b8682c|22|8
mouse|田鼠|m|1|O|w|gr,tf,tai,des|*|s|scent,call|#8a7060|20|6
molerat|裸鼹鼠|m|1|H|w|des|af|c|vib,contact|#e8b8a8|25|3
hedgehog|刺猬|m|1|I|w|tf,gr|eu,as|s|scent,threat|#8a7a6a|22|4
porcupine|豪猪|m|3|H|w|tf,des|af,as,na|s|warn,threat,scent|#5a4a40|35|4
skunk|臭鼬|m|2|O|w|tf,gr|na|s|warn,scent|#202020|25|5
badger|獾|m|3|O|w|tf|eu,as|s|scent|#6a6a6a|32|6
honeybadger|蜜獾|m|3|O|w|sav,des|af|s|warn,scent,threat|#2a2a2a|32|8
otter|水獭|m|3|C|a|wet,tf|eu,as|s|scent,call|#6a4a30|32|8
beaver|河狸|m|3|H|a|wet,tai|na,eu|p|scent,alarm|#6a4828|35|4
bat|蝙蝠|m|1|I|f|tf,rain,des|*|g|call,contact|#4a3a30|22|12
fruitbat|狐蝠|m|2|F|f|rain|as,oc,af|g|call,scent|#6a4a30|28|10
moose|驼鹿|m|6|H|a|tai|na,eu|s|call,scent,threat|#4a3a2a|50|10
reindeer|驯鹿|m|5|H|w|tun,tai|eu,as,na|g|contact,alarm,call|#8a7a68|45|13
reddeer|马鹿|m|5|H|w|tf,mtn|eu,as|g|call,scent,alarm|#8a5a38|45|14
whitetail|白尾鹿|m|4|H|w|tf,gr|na|g|flag,scent,call|#a87850|40|15
muskox|麝牛|m|5|H|w|tun|na|g|threat,scent,call|#4a3a30|50|8
bison|野牛|m|6|H|w|gr|na,eu|g|call,threat,contact|#4a3628|55|11
yak|野牦牛|m|6|H|w|mtn|as|g|call,threat|#2a2520|55|8
camel|双峰驼|m|6|H|w|des|as|g|call,threat|#b89060|55|9
oryx|剑羚|m|5|H|w|des|af,as|g|alarm,threat|#e0d8c8|45|13
ibex|北山羊|m|4|H|w|mtn|as,eu|g|alarm,display,threat|#8a7a60|40|11
mountaingoat|雪羊|m|4|H|w|mtn|na|g|alarm,threat|#f0f0e8|40|9
wildboar|野猪|m|4|O|w|tf,rain|eu,as|g|scent,call,threat|#4a3a2e|40|11
roe|狍子|m|3|H|w|tf,tai|eu,as|g|alarm,scent,flag|#b07a48|32|15
pangolin|穿山甲|m|2|I|w|rain,sav|as,af|s|scent|#8a7258|30|3
bluewhale|蓝鲸|m|6|P|s|sea|*|s|rumble,song|#4a6a8a|60|8
humpback|座头鲸|m|6|P|s|sea|*|g|song,display,contact|#3a4a5a|60|7
orca|虎鲸|m|6|C|s|sea|*|g|contact,call,display|#101418|58|14
dolphin|宽吻海豚|m|5|C|s|sea|*|g|contact,call,groom,food|#7a8a98|48|15
seal|斑海豹|m|4|C|a|sea,tun|*|g|call,contact|#8a8a80|40|9
walrus|海象|m|6|I|a|sea,tun|as,na,eu|g|call,display,threat|#8a6a58|55|6
manatee|海牛|m|5|H|s|sea,wet|na,sa,af|s|contact,groom|#7a7a78|50|3
sealion|海狮|m|4|C|a|sea|na,sa,oc|g|call,threat|#7a5a40|42|10
seaotter|海獭|m|3|C|s|sea|na,as|g|contact,groom|#5a4030|35|4
eagle|金雕|b|4|C|f|mtn,gr,tai|eu,as,na|p|display,call|#6a4a28|48|22
baldeagle|白头海雕|b|4|C|f|wet,tai|na|p|call,display|#4a3a2a|48|20
falcon|游隼|b|3|C|f|tf,gr,mtn,tun,wet|*|p|call,display|#5a5a68|38|30
owl|雕鸮|b|3|C|f|tf,tai,mtn|eu,as|s|call,threat|#8a6a48|40|14
snowyowl|雪鸮|b|3|C|f|tun|eu,as,na|s|call,display|#f4f4f0|38|14
vulture|秃鹫|b|4|S|f|sav,mtn,des|af,as,eu|g|display,threat|#3a3028|45|14
condor|安第斯神鹫|b|5|S|f|mtn|sa|s|display|#1a1a1a|55|14
ostrich|鸵鸟|b|5|H|w|sav,des|af|g|display,call,threat|#3a3030|48|18
emu|鸸鹋|b|5|O|w|gr,des,sav|oc|g|drum,call|#5a4a3a|45|14
rhea|美洲鸵|b|5|O|w|gr,sav|sa|g|call,display|#8a8070|42|15
penguin|帝企鹅|b|4|C|a|sea|an|g|call,contact,display|#202428|45|6
adelie|阿德利企鹅|b|3|C|a|sea|an|g|call,display,threat|#2a2a2a|35|6
albatross|信天翁|b|4|C|f|sea|*|p|display,call|#f0f0f0|55|18
gull|海鸥|b|3|O|f|sea,wet|*|g|call,alarm,food|#e8e8e8|30|14
pelican|鹈鹕|b|4|C|f|wet,sea|*|g|display|#f0ece0|40|12
flamingo|火烈鸟|b|4|P|a|wet|af,sa,eu,as|g|display,contact|#f08aa0|42|10
crane|丹顶鹤|b|4|O|a|wet|as|p|display,song,call|#f4f4f4|48|13
heron|苍鹭|b|4|C|a|wet|*|s|display,threat|#8a9098|38|11
swan|天鹅|b|4|H|a|wet|eu,as,na|p|display,call,threat|#fafafa|45|12
duck|绿头鸭|b|2|O|a|wet|*|g|display,call,alarm|#3a6a40|28|14
goose|大雁|b|3|H|f|wet,tun,gr|eu,as,na|g|contact,call,alarm|#8a8070|35|15
peacock|蓝孔雀|b|4|O|w|tf,rain|as|g|display,call,alarm|#2a5a9a|40|8
pheasant|环颈雉|b|3|O|w|gr,tf|as,eu,na|s|call,display,alarm|#9a5a30|30|10
grouse|松鸡|b|3|H|w|tai,tun|eu,as,na|g|display,drum,call|#6a5a48|30|9
woodpecker|啄木鸟|b|2|I|f|tf,tai|*|p|drum,call|#2a2a2a|28|10
macaw|金刚鹦鹉|b|3|F|f|rain|sa|g|contact,call,alarm|#d83020|45|14
toucan|巨嘴鸟|b|3|F|f|rain|sa|p|call,display|#1a1a1a|35|12
hornbill|犀鸟|b|4|F|f|rain|as,af|p|call|#2a2a2a|45|12
hummingbird|蜂鸟|b|1|N|f|rain,mtn,tf|na,sa|s|display,threat,song|#2aa060|20|16
sparrow|麻雀|b|1|O|f|gr,tf|*|g|song,alarm,food|#8a6a4a|20|10
crow|乌鸦|b|2|O|f|tf,gr,tai|*|g|call,alarm,food|#1a1a1a|32|12
magpie|喜鹊|b|2|O|f|tf,gr|eu,as|g|call,alarm|#2a2a3a|28|11
nightingale|夜莺|b|1|I|f|tf|eu,as,af|s|song,alarm|#8a6a50|20|10
lyrebird|琴鸟|b|2|I|w|tf|oc|s|song,display|#6a5040|30|7
bowerbird|园丁鸟|b|2|O|w|rain,tf|oc|s|display,song|#2a2a6a|28|8
birdofparadise|极乐鸟|b|2|F|f|rain|oc|s|display,call|#e8b020|28|10
kiwi|几维鸟|b|2|I|w|tf|oc|p|call,scent|#6a5040|30|5
roadrunner|走鹃|b|2|C|w|des|na|s|call,display|#7a6a50|25|12
sandgrouse|沙鸡|b|2|H|f|des|af,as|g|call,contact|#c8a878|25|18
puffin|北极海鹦|b|2|C|f|sea|eu,na|g|display,call|#1a1a1a|30|15
cassowary|鹤鸵|b|5|F|w|rain|oc|s|rumble,threat|#1a2a3a|45|12
crocodile|尼罗鳄|r|6|C|a|wet,sav|af|s|call,threat,vib|#5a6040|60|6
alligator|短吻鳄|r|6|C|a|wet|na,as|s|call,vib,threat|#3a4030|58|6
komodo|科莫多巨蜥|r|5|C|w|sav,tf|as|s|threat,scent|#6a6050|50|6
iguana|鬣蜥|r|3|H|w|rain|sa,na|s|display,color|#4a8a40|32|5
chameleon|变色龙|r|1|I|w|rain,tf|af|s|color,threat|#6ab040|22|1
gecko|壁虎|r|1|I|w|rain,des|*|s|call,scent|#b0a080|20|4
cobra|眼镜蛇|r|3|C|w|rain,sav|as,af|s|threat,warn,scent|#6a5a30|35|4
python|蟒蛇|r|5|C|a|rain,wet|as,af|s|scent|#6a6030|45|3
rattlesnake|响尾蛇|r|2|C|w|des,gr|na|s|warn,scent|#a08a60|30|4
seaturtle|绿海龟|r|5|H|s|sea|*|s|display|#4a6a40|60|5
tortoise|象龟|r|4|H|w|gr,des,sav|sa,af|s|call|#6a6050|60|1.5
frilled|伞蜥|r|2|I|w|sav,tf|oc|s|threat,display|#b08050|25|6
frog|青蛙|a|1|I|a|wet,tf|*|g|song,alarm|#4a8a3a|20|5
treefrog|树蛙|a|1|I|a|rain|*|g|song|#5ac050|20|4
dartfrog|箭毒蛙|a|1|I|w|rain|sa|s|song,warn|#1a6ae0|20|3
toad|蟾蜍|a|1|I|a|wet,tf,gr|*|s|song|#8a7a50|22|2
salamander|中国大鲵|a|4|C|s|wet|as|s|vib,scent|#5a4a38|50|2
axolotl|美西螈|a|1|C|s|wet|na|s|scent|#e8a8b0|25|2
salmon|鲑鱼|f|3|C|s|wet,sea|*|g|color,scent|#c86a50|30|8
greatwhite|大白鲨|f|6|C|s|sea|*|s|threat|#6a7a88|58|12
hammerhead|锤头鲨|f|5|C|s|sea|*|g|threat|#7a8a90|50|11
whaleshark|鲸鲨|f|6|P|s|sea|*|s|display|#5a6a80|60|4
manta|蝠鲼|f|5|P|s|sea|*|g|display|#3a3a40|55|6
clownfish|小丑鱼|f|1|O|s|sea|*|g|color,threat|#f07020|22|3
tuna|金枪鱼|f|4|C|s|sea|*|g|contact,color|#3a4a6a|38|18
sardine|沙丁鱼|f|1|P|s|sea|*|g|contact,alarmS|#b0c0d0|20|7
cod|鳕鱼|f|3|C|s|sea|*|g|call,contact|#8a8070|32|6
seahorse|海马|f|1|P|s|sea|*|p|display,color|#e0a040|20|1
pufferfish|河豚|f|2|O|s|sea|*|s|threat,warn|#c8b060|25|3
anglerfish|鮟鱇|f|2|C|s|sea|*|s|light|#3a3028|28|2
electriceel|电鳗|f|4|C|s|wet|sa|s|elec|#3a3a2a|40|4
piranha|食人鱼|f|2|C|s|wet|sa|g|call,contact|#8a7a70|25|9
carp|鲤鱼|f|2|O|s|wet|as,eu|g|alarmS,contact|#c09030|30|5
catfish|鲶鱼|f|3|O|s|wet|*|s|vib,scent|#5a5040|35|4
sturgeon|中华鲟|f|5|O|s|wet,sea|as|s|scent|#6a7078|55|4
octopus|章鱼|o|2|C|s|sea|*|s|color|#c86a5a|25|4
cuttlefish|乌贼|o|2|C|s|sea|*|s|color,display|#a08070|25|5
giantsquid|大王乌贼|o|5|C|s|sea|*|s|color,light|#a04a40|45|8
jellyfish|水母|o|2|P|s|sea|*|c|light|#f0d0f0|20|1
crab|招潮蟹|o|1|O|a|sea,wet|*|s|vib,display|#c06040|20|2
lobster|龙虾|o|2|O|s|sea|*|s|scent,vib|#a04030|30|2
krill|磷虾|o|1|P|s|sea|*|g|light,contact|#e88a7a|20|3
bee|蜜蜂|i|1|N|f|tf,gr,rain|*|c|dance,alarmS,phero|#e8b020|20|7
ant|蚂蚁|i|1|O|w|tf,rain,gr,des|*|c|trail,alarmS,groom|#5a2a1a|20|3
leafcutter|切叶蚁|i|1|H|w|rain|sa|c|trail,alarmS,vib|#8a3a1a|20|3
termite|白蚁|i|1|H|w|sav,rain|af,as,oc,sa|c|vib,trail|#e8d8b0|20|2
firefly|萤火虫|i|1|N|f|tf,wet,rain|*|s|light|#d8e040|20|3
cicada|蝉|i|1|H|f|tf,rain|*|g|song|#6a7040|20|4
cricket|蟋蟀|i|1|H|w|gr,tf|*|s|song,threat|#4a3a28|20|3
locust|沙漠蝗|i|1|H|f|des,gr,sav|af,as|g|contact,phero|#b8a040|20|6
monarch|帝王蝶|i|1|N|f|tf,gr|na,sa|g|display,phero|#f08020|20|5
silkmoth|蛾|i|1|N|f|tf,rain|*|s|phero|#d8d0c0|20|4
dragonfly|蜻蜓|i|1|I|f|wet,tf|*|s|display,threat|#3a8ab0|20|12
mantis|螳螂|i|1|I|w|tf,rain,gr|*|s|threat,phero|#7ab040|20|2
rhinobeetle|独角仙|i|1|F|w|tf,rain|as|s|threat,vib|#4a2a1a|22|2
dungbeetle|蜣螂|i|1|H|w|sav,gr,des|af,eu,as,oc|s|phero,vib|#2a2a2a|20|2
scorpion|蝎子|i|1|C|w|des|*|s|vib,threat,display|#8a6a3a|25|2
spider|园蛛|i|1|I|w|tf,gr,rain|*|s|vib|#6a5a40|20|2
tarantula|捕鸟蛛|i|2|C|w|rain,des|sa,na|s|vib,threat|#4a3a30|28|2
swallowtail|凤蝶|i|1|N|f|rain,tf|*|s|display,phero|#2a2a2a|20|5
waterstrider|水黾|i|1|I|s|wet|*|s|vib|#6a6a6a|20|4
`;

  const SPECIES = RAW.trim().split('\n').map((line, index) => {
    const [key, name, cls, size, diet, move, biomes, zones, social, signals, color, life, speed] = line.split('|');
    return {
      index, key, name, cls, size: Number(size), diet, move, biomes: biomes.split(','), zones: zones.split(','),
      social, signals: signals.split(','), color, life: Number(life), speed: Number(speed),
      nocturnal: NOCTURNAL.includes(key),
    };
  });
  const BY_KEY = Object.fromEntries(SPECIES.map(s => [s.key, s]));

  // 一窝生几个：大型哺乳动物一胎一个，鱼、虫、蛙一次产很多卵
  function litterOf(sp) {
    if (sp.cls === 'f' || sp.cls === 'i' || sp.cls === 'o' || sp.cls === 'a') return sp.size >= 4 ? 30 : 200;
    if (sp.cls === 'r') return sp.size >= 5 ? 20 : 8;
    if (sp.cls === 'b') return sp.size >= 5 ? 6 : sp.size >= 3 ? 3 : 4;
    return sp.size >= 5 ? 1 : sp.size >= 3 ? 2 : 4;
  }

  return { SIGNALS, MODS, BIOMES, FOOD, ZONES, CLASSES, DIETS, MOVES, SOCIAL, SPECIES, BY_KEY, litterOf };
});
