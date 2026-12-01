/*
 * 名刺のOCR結果（生テキスト）を項目ごとに振り分ける。
 * ブラウザでは window.parseCard、Node では module.exports.parseCard として使う。
 */
(function (root) {
  'use strict';

  const RE_EMAIL = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/;
  const RE_URL = /(?:https?:\/\/|www\.)[^\s]+|\b[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)*\.(?:com|co\.jp|or\.jp|ne\.jp|jp|vn|com\.vn|net|org|io|asia|biz)\b(?:\/[^\s]*)?/i;
  const RE_PHONE = /\(?\+?\d[\d\s().\-]{7,}\d/;
  const RE_COMPANY = /株式会社|有限会社|合同会社|一般社団法人|公益財団法人|\(株\)|\(有\)|(?:^|[^a-z])(?:co\.?|company|corp(?:oration)?\.?|inc\.?|ltd\.?|llc|jsc|gmbh|limited)(?![a-z])|công ty|cty|tập đoàn|tnhh|cổ phần/i;
  const RE_ADDR = /〒|(?:都|道|府|県).{1,8}(?:市|区|町|村|郡)|(?:市|区|町|村|郡).{0,12}\d|丁目|番地|ビル|タワー|\d+F\b|\d+階|\d+-\d+-\d+|(?:^|[^a-z])(?:street|st\.|road|rd\.|avenue|ave\.|floor|tower|building|bldg|ward|district|city|lane|blvd)(?![a-z])|tầng|đường|phố|phường|quận|huyện|tỉnh|(?:^|[^a-z])tp\.|hà nội|hanoi|ha noi|hồ chí minh|ho chi minh|đà nẵng|hải phòng|việt nam|vietnam|japan|日本/i;
  const RE_TITLE = /代表取締役|取締役|社長|会長|部長|次長|課長|係長|主任|主査|室長|所長|店長|支配人|理事|顧問|監査役|マネージャー|マネジャー|リーダー|エンジニア|担当|代表|(?:^|[^a-z])(?:ceo|cto|cfo|coo|cio|president|vice president|vp|director|manager|chief|head of|engineer|executive|officer|sales|representative|consultant|supervisor|leader|specialist|assistant|secretary)(?![a-z])|giám đốc|trưởng phòng|phó phòng|nhân viên|chuyên viên|kế toán|trợ lý|chủ tịch|kỹ sư/i;
  const RE_DEPT_JP = /^.{2,}(?:部|課|室|チーム|グループ|センター|営業所|支店|本部)$/;
  const RE_DEPT_EN = /(?:^|[^a-z])(?:department|dept\.?|division|team|group|section|unit)(?![a-z])|bộ phận/i;
  const RE_CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
  const RE_KANA_ONLY = /^[\u3040-\u309f\u30a0-\u30ff\u30fc\s・]+$/;

  // 業種の候補（アプリの入力候補・絞り込みにも使う）
  const INDUSTRIES = ['建設', '不動産', '製造', '商社・卸売', '小売・飲食', 'IT・通信', '金融・保険', '運輸・物流', '医療・福祉', '教育・研究', '官公庁・団体', 'サービス', 'その他'];
  // 会社名から業種を推定する（わかる場合だけ。外れることもあるので、保存前に直せる）
  const INDUSTRY_RULES = [
    ['建設', /建設|建築|工務店|土木|施工|ゼネコン|設計事務所|xây dựng|construction|engineering/i],
    ['不動産', /不動産|地所|ハウジング|real estate|bất động sản|property/i],
    ['金融・保険', /銀行|証券|保険|信用金庫|リース|ファイナンス|ngân hàng|bảo hiểm|bank|insurance|finance|securities/i],
    ['IT・通信', /ソフト|システム|ネットワーク|通信|テレコム|情報|テクノロジー|デジタル|software|technology|tech\b|digital|telecom|viễn thông|công nghệ|\bit\b/i],
    ['運輸・物流', /運輸|物流|海運|運送|通運|倉庫|ロジスティクス|logistics|shipping|vận tải|vận chuyển|forwarding/i],
    ['医療・福祉', /病院|クリニック|医療|薬品|製薬|介護|福祉|hospital|clinic|pharma|y tế|bệnh viện/i],
    ['教育・研究', /大学|学校|学園|教育|研究所|university|school|education|giáo dục|đại học/i],
    ['官公庁・団体', /市役所|県庁|省$|庁$|協会|組合|商工会議所|財団|jetro|jica|hiệp hội|bộ\s|sở\s|association|chamber/i],
    ['商社・卸売', /商事|商会|貿易|商店|物産|trading|thương mại|xuất nhập khẩu|import|export/i],
    ['製造', /製作所|製造|工業|電機|電子|電気|electronics|electric|化学|精機|機械|金属|鉄鋼|工場|製鋼|manufactur|industr|sản xuất|chế tạo|công nghiệp|mold|precision/i],
    ['小売・飲食', /スーパー|百貨店|ストア|飲食|レストラン|食品|フーズ|restaurant|retail|foods?\b|nhà hàng|siêu thị/i],
    ['サービス', /サービス|コンサル|人材|派遣|広告|service|consult|staffing|dịch vụ|tư vấn/i],
  ];
  function guessIndustry(company) {
    const c = String(company || '').normalize('NFKC').trim();
    if (!c) return '';
    // 「〜組」で終わる会社名は建設会社が多い（労働組合などは除く）
    if (/組$/.test(c.replace(/(株式会社|\(株\)|有限会社)/g, '')) && !/組合$/.test(c)) return '建設';
    for (const [name, re] of INDUSTRY_RULES) if (re.test(c)) return name;
    return '';
  }

  function cleanLine(s) {
    s = s.replace(/\u3000/g, ' ');
    // 日本語OCRは文字間に空白を入れがちなので詰める
    s = s.replace(/([\u3040-\u30ff\u3400-\u9fff])\s+(?=[\u3040-\u30ff\u3400-\u9fff])/g, '$1');
    s = s.replace(/^[\s|\\/_=~*•・■□●○◆◇▪]+/, '').replace(/[\s|\\_=~*]+$/, '');
    return s.trim();
  }

  function splitPhoneSegments(line) {
    const label = '(?:tel|fax|mobile|mob|phone|電話|携帯|ファックス|ファクス)(?![a-z])';
    return line
      .replace(new RegExp('(\\d)\\s+(?=' + label + ')', 'gi'), '$1\n')
      .replace(new RegExp('\\s*[/|]\\s*(?=' + label + ')', 'gi'), '\n')
      .split('\n');
  }

  function phoneLabel(line) {
    const l = line.toLowerCase();
    if (/fax|ファックス|ファクス/.test(l) || /(^|\s)f\s*[:.]/.test(l)) return 'fax';
    if (/(^|[^a-z])(mob|mobile|cell|hotline)(?![a-z])|携帯|di động|(^|\s)m\s*[:.]/.test(l)) return 'mobile';
    if (/(^|[^a-z])(tel|phone)(?![a-z])|電話|điện thoại|(^|\s)(t|p|đt|dt)\s*[:.]/.test(l)) return 'tel';
    return null;
  }

  function digitRatio(line) {
    const compact = line.replace(/\s/g, '');
    if (!compact) return 0;
    return (compact.match(/\d/g) || []).length / compact.length;
  }

  function parseCard(raw) {
    const o = {
      name: '', kana: '', company: '', industry: '', dept: '', title: '',
      tel: '', mobile: '', email: '', address: '', url: '', memo: ''
    };
    const faxes = [];
    const addr = [];
    const left = [];

    const lines = String(raw || '')
      .normalize('NFKC')
      .split(/\r?\n/)
      .flatMap(splitPhoneSegments)
      .map(cleanLine)
      .filter((l) => l.length >= 2);

    for (let line of lines) {
      // ラベルだけ取り除く
      line = line.replace(/^(?:e-?mail|mail|メール|url|web(?:site)?|ホームページ|hp)\s*[:：]?\s*/i, '');

      const em = line.match(RE_EMAIL);
      if (em) {
        if (!o.email) o.email = em[0];
        line = line.replace(em[0], ' ').trim();
      }
      const um = line.match(RE_URL);
      if (um) {
        if (!o.url) o.url = um[0].replace(/[.,;)]+$/, '');
        line = line.replace(um[0], ' ').trim();
      }
      if (line.length < 2) continue;

      // 電話・FAX
      const pm = line.match(RE_PHONE);
      const label = phoneLabel(line);
      if (pm && (label || (!RE_ADDR.test(line) && digitRatio(line) > 0.5))) {
        const num = pm[0].trim().replace(/\s{2,}/g, ' ');
        const compact = num.replace(/[^\d+]/g, '');
        if (label === 'fax') {
          faxes.push(num);
        } else {
          const mobileLike = label === 'mobile' || (!label && /^(?:\+81|0)[789]0\d{8}$/.test(compact));
          if (mobileLike) {
            if (!o.mobile) o.mobile = num; else if (!o.tel) o.tel = num;
          } else {
            if (!o.tel) o.tel = num; else if (!o.mobile) o.mobile = num;
          }
        }
        continue;
      }

      // 会社名
      if (!o.company && RE_COMPANY.test(line) && !/〒/.test(line)) {
        o.company = line;
        continue;
      }

      // 住所
      if (RE_ADDR.test(line)) {
        addr.push(line);
        continue;
      }

      // 部署・役職
      if (RE_CJK.test(line)) {
        const tokens = line.split(/\s+/);
        const t = [];
        const d = [];
        const rest = [];
        tokens.forEach((k) => {
          const joined = k.match(/^(.{2,}?(?:部|課|室|グループ|チーム))((?:代表取締役|取締役|副?部長|次長|課長|係長|主任|室長|リーダー|マネージャー|担当).*)$/);
          if (joined) { d.push(joined[1]); t.push(joined[2]); }
          else if (RE_TITLE.test(k)) t.push(k);
          else if (RE_DEPT_JP.test(k)) d.push(k);
          else rest.push(k);
        });
        if (t.length || d.length) {
          if (!o.title && t.length) o.title = t.join(' ');
          if (!o.dept && d.length) o.dept = d.join(' ');
          if (rest.length) left.push(rest.join(' '));
          continue;
        }
      } else {
        if (!o.dept && RE_DEPT_EN.test(line)) { o.dept = line; continue; }
        if (!o.title && RE_TITLE.test(line)) { o.title = line; continue; }
        if (!o.dept && /(?:^|\s)phòng\s/i.test(line)) { o.dept = line; continue; }
      }

      left.push(line);
    }

    // 氏名・ふりがな
    const cands = left.filter((l) => !/\d/.test(l) && l.length <= 30);
    const nonKana = cands.filter((l) => !RE_KANA_ONLY.test(l));
    const kana = cands.filter((l) => RE_KANA_ONLY.test(l));
    const cjkName = nonKana.find((l) => RE_CJK.test(l) && l.length <= 10);
    const latinName = nonKana.find(
      (l) => /^[A-Za-z\u00C0-\u1EF9.'’\-\s]+$/.test(l) && l.split(/\s+/).length <= 5
    );
    o.name = cjkName || latinName || nonKana[0] || kana[0] || '';
    if (kana.length && kana[0] !== o.name) o.kana = kana[0];

    o.industry = guessIndustry(o.company);
    o.address = addr.join('\n');
    if (faxes.length) o.memo = 'FAX: ' + faxes.join(' / ');

    Object.keys(o).forEach((k) => { o[k] = String(o[k]).trim(); });
    return o;
  }

  root.parseCard = parseCard;
  root.INDUSTRIES = INDUSTRIES;
  root.guessIndustry = guessIndustry;
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseCard, guessIndustry, INDUSTRIES };
})(typeof window !== 'undefined' ? window : globalThis);
