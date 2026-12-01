const { parseCard } = require('../parse.js');
const samples = {
  jp: `株式会社サンプル商事
営業部 部長
山 田 太 郎
ヤマダ タロウ
〒100-0005 東京都千代田区丸の内1-1-1
丸の内ビル 10F
TEL 03-1234-5678 FAX 03-1234-5679
携帯 090-1234-5678
yamada@sample.co.jp
https://www.sample.co.jp`,
  vn: `CÔNG TY TNHH ABC VIỆT NAM
NGUYỄN VĂN AN
Giám đốc kinh doanh
Tầng 5, Tòa nhà XYZ, 123 Đường Láng, Đống Đa, Hà Nội
Tel: (+84) 24 3825 1234
Mobile: +84 912 345 678
Email: an.nguyen@abc.com.vn
www.abc.com.vn`,
  en: `ACME Corporation
John Smith
Senior Sales Manager
Sales Department
1-2-3 Marunouchi, Chiyoda-ku, Tokyo 100-0005, Japan
T: +81 3 1234 5678
M: +81 90 1234 5678
john.smith@acme.com
www.acme.com`,
};
for (const [k, v] of Object.entries(samples)) {
  console.log('---', k);
  console.log(parseCard(v));
}
