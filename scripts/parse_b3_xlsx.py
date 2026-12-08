import sys, json, re, zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}

def read_xlsx_sheets(path):
    sheets = []
    with zipfile.ZipFile(path, 'r') as z:
        shared = []
        if 'xl/sharedStrings.xml' in z.namelist():
            root = ET.fromstring(z.read('xl/sharedStrings.xml'))
            for si in root.findall('m:si', NS):
                shared.append(''.join(t.text or '' for t in si.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t')))

        wb_names = {}
        if 'xl/workbook.xml' in z.namelist() and 'xl/_rels/workbook.xml.rels' in z.namelist():
            wb = ET.fromstring(z.read('xl/workbook.xml'))
            rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
            rid_to_target = {r.attrib['Id']: r.attrib['Target'] for r in rels}
            for sh in wb.findall('.//m:sheet', NS):
                name = sh.attrib.get('name', '')
                rid = next((v for k, v in sh.attrib.items() if k.endswith('id')), '')
                target = rid_to_target.get(rid, '').lstrip('/')
                if target and not target.startswith('xl/'):
                    target = 'xl/' + target
                if target:
                    wb_names[target] = name

        sheet_files = sorted([n for n in z.namelist() if re.match(r'^xl/worksheets/sheet\d+\.xml$', n)])
        for sf in sheet_files:
            root = ET.fromstring(z.read(sf))
            rows = []
            for row in root.findall('.//m:sheetData/m:row', NS):
                vals = []
                for c in row.findall('m:c', NS):
                    ref = c.attrib.get('r', '')
                    col_letters = re.match(r'^([A-Z]+)', ref)
                    if col_letters:
                        idx = 0
                        for ch in col_letters.group(1):
                            idx = idx * 26 + (ord(ch) - ord('A') + 1)
                        idx -= 1
                        while len(vals) < idx:
                            vals.append('')
                    t = c.attrib.get('t', '')
                    v_el = c.find('m:v', NS)
                    is_el = c.find('m:is', NS)
                    val = ''
                    if t == 's' and v_el is not None and v_el.text is not None:
                        si = int(v_el.text)
                        val = shared[si] if 0 <= si < len(shared) else ''
                    elif t == 'inlineStr' and is_el is not None:
                        val = ''.join(x.text or '' for x in is_el.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t'))
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    vals.append(val)
                if any(str(x).strip() for x in vals):
                    rows.append(vals)
            sheets.append((wb_names.get(sf, sf), rows))
    return sheets

def parse_num(v):
    if v is None:
        return None
    s = str(v).strip().replace('R$', '').replace(' ', '')
    if not s or s == '-':
        return None
    if ',' in s and '.' in s:
        s = s.replace('.', '').replace(',', '.')
    elif ',' in s:
        s = s.replace(',', '.')
    try:
        return float(s)
    except ValueError:
        return None

def extract_ticker(val):
    if not val:
        return ''
    m = re.search(r'\b([A-Z]{4}\d{1,2}F?)\b', str(val).upper())
    return m.group(1) if m else ''

def infer_kind(sheet_name, ticker):
    sn = (sheet_name or '').lower()
    if 'etf' in sn or ticker in ('IVVB11', 'BOVA11', 'SMAL11', 'HASH11', 'WRLD11', 'SPXI11', 'DIVO11'):
        return 'ETF'
    if 'fii' in sn or 'fundo' in sn:
        return 'FII'
    return 'Ação'

def parse_b3(path):
    by_ticker = {}
    for sheet_name, rows in read_xlsx_sheets(path):
        header_idx = None
        cols = {}
        for i, r in enumerate(rows[:15]):
            low = [str(x).strip().lower() for x in r]
            if any('código de negociação' in c or 'codigo de negociacao' in c or c == 'produto' or 'código' in c for c in low) and any('quantidade' in c for c in low):
                header_idx = i
                for idx, c in enumerate(low):
                    if 'código de negociação' in c or 'codigo de negociacao' in c or 'ticker' in c:
                        cols['ticker'] = idx
                    elif c == 'produto' or 'produto' in c:
                        cols.setdefault('produto', idx)
                    elif 'quantidade' in c and 'qty' not in cols:
                        cols['qty'] = idx
                    elif ('preço médio' in c or 'preco medio' in c or 'preço de fechamento' in c or 'preco de fechamento' in c or 'preço' in c) and 'price' not in cols:
                        cols['price'] = idx
                    elif 'valor atualizado' in c or 'valor líquido' in c or 'valor total' in c:
                        cols.setdefault('total', idx)
                break
        if header_idx is None:
            continue
        for r in rows[header_idx + 1:]:
            t_raw = r[cols['ticker']] if 'ticker' in cols and cols['ticker'] < len(r) else ''
            p_raw = r[cols['produto']] if 'produto' in cols and cols['produto'] < len(r) else ''
            ticker = extract_ticker(t_raw) or extract_ticker(p_raw)
            if not ticker:
                continue
            qty = parse_num(r[cols['qty']] if 'qty' in cols and cols['qty'] < len(r) else None)
            if not qty or qty <= 0:
                continue
            price = parse_num(r[cols['price']] if 'price' in cols and cols['price'] < len(r) else None)
            if (not price or price <= 0) and 'total' in cols and cols['total'] < len(r):
                tot = parse_num(r[cols['total']])
                if tot and tot > 0:
                    price = tot / qty
            kind = infer_kind(sheet_name, ticker)
            if ticker in by_ticker:
                by_ticker[ticker]['qty'] += qty
            else:
                by_ticker[ticker] = {
                    'ticker': ticker,
                    'kind': kind,
                    'qty': int(qty) if float(qty).is_integer() else round(qty, 4),
                    'avgPrice': round(price, 2) if price else 0
                }
    return list(by_ticker.values())

if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps(parse_b3(sys.argv[1]), ensure_ascii=False))
