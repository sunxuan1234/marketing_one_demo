/* 真实 Excel(.xlsx) 生成器：OOXML 部件 + store 法 ZIP，自包含无外部依赖。
   有限数字写 t="n" 数值单元格；其余非空值写 t="inlineStr" 字面文本（Excel 不会当公式执行，无需 ' 前缀）；null/undefined/'' 省略单元格。 */
window.WBXlsx=(()=>{
  'use strict';

  /* ---------- 真实 ZIP（store 法，无依赖）：CRC32 / UTF-8 flag / 中央目录 / EOCD ---------- */
  const CRC_TABLE=(()=>{
    const table=new Uint32Array(256);
    for(let n=0;n<256;n++){
      let c=n;
      for(let k=0;k<8;k++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
      table[n]=c>>>0;
    }
    return table;
  })();
  function crc32(bytes){
    let c=0xFFFFFFFF;
    for(let i=0;i<bytes.length;i++)c=CRC_TABLE[(c^bytes[i])&0xFF]^(c>>>8);
    return (c^0xFFFFFFFF)>>>0;
  }
  function dosDateTime(ts){
    const d=new Date(ts);
    const year=Math.max(1980,d.getFullYear());
    return {
      time:(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),
      date:((year-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate()
    };
  }
  function buildZip(files,ts){
    const enc=new TextEncoder();
    const dt=dosDateTime(ts);
    const entries=files.map(file=>{
      const name=enc.encode(file.name);
      const data=typeof file.data==='string'?enc.encode(file.data):file.data;
      return {name,data,crc:crc32(data)};
    });
    let size=22; // EOCD
    entries.forEach(e=>{size+=30+e.name.length+e.data.length+46+e.name.length;});
    const buffer=new ArrayBuffer(size);
    const view=new DataView(buffer);
    const bytes=new Uint8Array(buffer);
    let offset=0;
    const u16=v=>{view.setUint16(offset,v,true);offset+=2;};
    const u32=v=>{view.setUint32(offset,v>>>0,true);offset+=4;};
    const raw=arr=>{bytes.set(arr,offset);offset+=arr.length;};
    const localOffsets=[];
    entries.forEach(e=>{
      localOffsets.push(offset);
      u32(0x04034b50);u16(20);u16(0x0800);u16(0);u16(dt.time);u16(dt.date);
      u32(e.crc);u32(e.data.length);u32(e.data.length);u16(e.name.length);u16(0);
      raw(e.name);raw(e.data);
    });
    const cdStart=offset;
    entries.forEach((e,i)=>{
      u32(0x02014b50);u16(20);u16(20);u16(0x0800);u16(0);u16(dt.time);u16(dt.date);
      u32(e.crc);u32(e.data.length);u32(e.data.length);u16(e.name.length);
      u16(0);u16(0);u16(0);u16(0);u32(0);u32(localOffsets[i]);
      raw(e.name);
    });
    const cdSize=offset-cdStart;
    u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);u32(cdSize);u32(cdStart);u16(0);
    return bytes;
  }

  /* ---------- OOXML 工具 ---------- */
  const XML_DECL='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const MAIN_NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL_NS='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG_REL_NS='http://schemas.openxmlformats.org/package/2006/relationships';
  const CT_NS='http://schemas.openxmlformats.org/package/2006/content-types';
  // 先剔除 XML 1.0 非法控制字符，再转义 & < > " '（& 必须最先）。
  const esc=s=>String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  const colName=index=>{let s='',n=index;while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26);}return s;};
  const displayLen=s=>{let w=0;for(let i=0;i<s.length;i++)w+=s.charCodeAt(i)>0x2E7F?2:1;return w;};
  // sheet 名：去掉 Excel 非法字符、≤31 字符、去首尾空格，空名兜底，重名加序号。
  const sheetName=(raw,index,used)=>{
    let name=String(raw==null?'':raw).replace(/[\\/:*?[\]]/g,'_').trim().slice(0,31)||('Sheet'+(index+1));
    const base=name;let n=2;
    while(used.has(name)){const suffix='('+n+')';name=base.slice(0,31-suffix.length)+suffix;n++;}
    used.add(name);
    return name;
  };

  const STYLES_XML=XML_DECL+'<styleSheet xmlns="'+MAIN_NS+'">'
    +'<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
    +'<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    +'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    +'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    +'<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
    +'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    +'</styleSheet>';
  const ROOT_RELS=XML_DECL+'<Relationships xmlns="'+PKG_REL_NS+'">'
    +'<Relationship Id="rId1" Type="'+REL_NS+'/officeDocument" Target="xl/workbook.xml"/>'
    +'</Relationships>';

  function contentTypesXml(sheetCount){
    let xml=XML_DECL+'<Types xmlns="'+CT_NS+'">'
      +'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      +'<Default Extension="xml" ContentType="application/xml"/>'
      +'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      +'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    for(let i=1;i<=sheetCount;i++)xml+='<Override PartName="/xl/worksheets/sheet'+i+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    return xml+'</Types>';
  }
  function workbookXml(sheets){
    return XML_DECL+'<workbook xmlns="'+MAIN_NS+'" xmlns:r="'+REL_NS+'"><sheets>'
      +sheets.map((s,i)=>'<sheet name="'+esc(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')
      +'</sheets></workbook>';
  }
  function workbookRels(sheetCount){
    let xml=XML_DECL+'<Relationships xmlns="'+PKG_REL_NS+'">';
    for(let i=1;i<=sheetCount;i++)xml+='<Relationship Id="rId'+i+'" Type="'+REL_NS+'/worksheet" Target="worksheets/sheet'+i+'.xml"/>';
    return xml+'<Relationship Id="rId'+(sheetCount+1)+'" Type="'+REL_NS+'/styles" Target="styles.xml"/></Relationships>';
  }

  function sheetXml(sheet){
    const headers=sheet.headers||[],rows=sheet.rows||[];
    const widths=[];
    let colCount=0;
    const trackWidth=(i,text)=>{const w=displayLen(text)+2;if(w>(widths[i]||0))widths[i]=w;};
    const rowXml=(cells,rowNum)=>{
      if(cells.length>colCount)colCount=cells.length;
      const parts=['<row r="'+rowNum+'">'];
      for(let i=0;i<cells.length;i++){
        const v=cells[i];
        if(v==null||v==='')continue;
        const ref=colName(i+1)+rowNum;
        if(typeof v==='number'&&isFinite(v)){
          parts.push('<c r="'+ref+'" t="n"><v>'+v+'</v></c>');
          trackWidth(i,String(v));
        }else{
          const text=typeof v==='object'?JSON.stringify(v):String(v);
          if(text==='')continue;
          const preserve=/^\s|\s$/.test(text)?' xml:space="preserve"':'';
          parts.push('<c r="'+ref+'" t="inlineStr"><is><t'+preserve+'>'+esc(text)+'</t></is></c>');
          trackWidth(i,text);
        }
      }
      parts.push('</row>');
      return parts.join('');
    };
    const body=[rowXml(headers,1)];
    for(let i=0;i<rows.length;i++)body.push(rowXml(rows[i],i+2));
    let cols='';
    if(colCount>0){
      const colParts=[];
      for(let i=0;i<colCount;i++)colParts.push('<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+Math.min(60,Math.max(8,widths[i]||8))+'" customWidth="1"/>');
      cols='<cols>'+colParts.join('')+'</cols>';
    }
    const dimension='<dimension ref="A1'+(colCount>0?':'+colName(colCount)+(rows.length+1):'')+'"/>';
    return XML_DECL+'<worksheet xmlns="'+MAIN_NS+'">'+dimension+cols+'<sheetData>'+body.join('')+'</sheetData></worksheet>';
  }

  /* sheets=[{name,headers:[...],rows:[[...]]}] → Uint8Array（真实 .xlsx）。第一行 headers，其后 rows。 */
  function workbook(sheets){
    if(!Array.isArray(sheets)||sheets.length===0)throw new Error('WBXlsx.workbook 需要至少一个工作表');
    const used=new Set();
    const normalized=sheets.map((s,i)=>({name:sheetName(s&&s.name,i,used),headers:(s&&s.headers)||[],rows:(s&&s.rows)||[]}));
    const files=[
      {name:'[Content_Types].xml',data:contentTypesXml(normalized.length)},
      {name:'_rels/.rels',data:ROOT_RELS},
      {name:'xl/workbook.xml',data:workbookXml(normalized)},
      {name:'xl/_rels/workbook.xml.rels',data:workbookRels(normalized.length)},
      {name:'xl/styles.xml',data:STYLES_XML}
    ];
    normalized.forEach((s,i)=>files.push({name:'xl/worksheets/sheet'+(i+1)+'.xml',data:sheetXml(s)}));
    return buildZip(files,Date.now());
  }

  return {workbook};
})();
