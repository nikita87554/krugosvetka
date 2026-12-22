// Из чего брать неправильные варианты. Коды стран через пробел.
const groups = (list) => list.map((s) => s.split(' '));

// Эти флаги почти не отличить: вместе в вариантах они не появляются.
const NEVER_TOGETHER = groups(['td ro', 'id mc']);

// Похожие флаги: цвета, расположение полос, общие детали.
const SIMILAR = groups([
  'td ro md ad be', 'co ec ve am', 'nl lu py hr fr', 'ru si sk rs hr', 'id mc pl sg mt',
  'at lv pe lb ca', 'ie ci it mx in ne', 'ml gn sn cm gw bj', 'gh bo et lt mm bf', 'bg hu ir tj it mx',
  'eg sy iq ye sd', 'jo ps sd kw ae', 'dk no is fi se', 'au nz tv fj', 'sv ni hn gt ar', 'ar uy sv gr',
  'cu cz ph tl dj bs', 'us lr my tg uy gr', 'cl tg lr ws mm', 'jp bd pw la kz', 'tr tn dz pk mv az',
  'cn vn ma kg so', 'mr pk sa tm dz', 'az uz tm', 'tz na cd cg kn tt sb mh', 'ch to dk ge gb',
  'za vu gy gd zw mz', 'ss ke mw sd ly jo af', 'th cr kh kp la sr', 'gm sr cr mu cf', 'il gr fi so fm',
  'ua kz se pw', 'sl ga uz ee rw', 'qa bh', 'sm va ad', 'bb vc ag lc bs', 'gd dm kn vc gy',
  'bi jm gb', 'pa do cl', 'bz ht do li', 'ao mz pg ki', 'mg bj om ae by', 'mn am kg', 'bt lk bn al me',
  'er zm tm np', 'pt by bf', 'es ad me', 'ba cv na', 'cy mk', 'kr jp', 'br ag', 'mk vn', 'mv bd pw',
  'sz ke ls', 'ls sl ee', 'mu sc cf km', 'km sc st', 'st gq gy', 'ng dz pk', 'nr pw kz sb', 'ws au nz',
]);

// Соседи по региону.
const REGIONS = groups([
  'dk fi is no se', 'ee lv lt by ua md pl ru', 'gb ie fr be nl lu mc', 'de at ch li cz sk hu pl si',
  'es pt ad it sm va mt fr', 'al ba bg hr gr me mk rs si ro',
  'bh kw om qa sa ae ye iq ir', 'cy il jo lb ps sy tr iq', 'am az ge tr ir', 'kz kg tj tm uz af mn',
  'af bd bt in mv np pk lk', 'bn kh id la my mm ph sg th tl vn', 'cn jp kp kr mn',
  'dz eg ly ma sd tn mr', 'bj bf cv ci gm gh gn gw lr ml mr ne ng sn sl tg', 'cm cf td cg cd gq ga st ao',
  'bi dj er et ke rw so ss ug tz sd', 'ao bw sz ls mw mz na za zm zw', 'km mg mu sc cv st',
  'ca mx us', 'bz cr sv gt hn ni pa mx', 'cu do ht jm bs tt', 'ag bb dm gd kn lc vc tt bs',
  'ar bo br cl py uy', 'br bo co ec gy pe sr ve',
  'au nz pg fj sb vu', 'ki mh fm nr pw tv', 'ws to fj tv ki vu',
]);
