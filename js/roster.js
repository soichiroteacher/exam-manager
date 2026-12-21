'use strict';
// 「名簿」タブ: 生徒名簿は、名簿・アカウント管理アプリ(../account-manager。旧名 アカウント管理)のデータのフォルダの
// 「名簿・アカウント管理_YYYY年度.json」から読み込む(全アプリ共通のルール「データファイルの置き方と自動バックアップ」)。
// このアプリでは名簿を直さない(2026-10-26 ユーザー:「アカウント管理アプリからもってきてください」。
// ../アプリ候補.md の「全体に効く案: 生徒名簿の元を1つにする」)。
// 生徒は、卒業まで変わらない「生徒管理番号」(manageNo。例 2026001)で見分ける(2026-12-12)。学籍番号(studentNo)は年・組・番号の4桁(1203)で、
// 進級・クラス替えで変わり、別の生徒が同じ番号になるので、見分けるのには使わない(表示だけ)。
// 転入出・進級・クラス替えで組・番号が変わっても、点数・配慮の記録は同じ生徒に付いたまま。
// 転出・卒業した生徒は消さずに status を変え、記録を残す。

// 在籍している生徒か(status がない古いデータは在籍とみなす)
function isEnrolled(s){ return !s.status || s.status==='在籍'; }
// 名簿・アカウント管理アプリのクラス名(「1年2組」「１年２組」「1-2」など)から学年と組を取り出す
function parseClassName(text){
  const t = String(text||'').replace(/[０-９]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0));
  let m = t.match(/(\d+)\s*年\s*(\d+)\s*組?/) || t.match(/^\s*(\d+)\s*[-ー－の]\s*(\d+)\s*$/);
  return m ? { grade:Number(m[1]), cls:Number(m[2]) } : null;
}
// 名簿・アカウント管理アプリのデータファイルの中身から、名簿の行を取り出す
function readAccountManagerRoster(obj){
  if(!obj || obj.format!=='account-manager-data') throw new Error(CONFIG.rosterAppName+'アプリのデータファイル(「'+CONFIG.rosterAppName+'_YYYY年度.json」)ではないようです。');
  if(!Array.isArray(obj.students)){
    if(obj.data || obj.iv) throw new Error('このファイルは以前の形式(パスコードで暗号化したもの)です。'+CONFIG.rosterAppName+'アプリで一度開いて「編集する」を押して保存すると、読み込める形になります。');
    throw new Error('生徒の名簿が見つかりません。');
  }
  const list = [], skipped = [];
  obj.students.forEach(s=>{
    const name = String(s.name||'').trim(), no = String(s.studentNo||'').trim(), manageNo = String(s.manageNo||'').trim();
    const status = ['在籍','転出','卒業'].includes(s.status) ? s.status : '在籍';
    const label = (s.className||'')+' '+(s.number||'')+'番 '+name;
    if(!manageNo && !no){ if(status==='在籍') skipped.push(label+'(生徒管理番号がない)'); return; }
    const gc = parseClassName(s.className), num = toNum(s.number);
    if(status==='在籍' && (!gc || !(num>=0))){ skipped.push(label+'(クラスか出席番号が読めない)'); return; }
    list.push({ manageNo, studentNo:no, name, kana:String(s.kana||'').trim(), grade: gc ? gc.grade : 0, cls: gc ? gc.cls : 0, no: num>=0 ? num : 0, status, statusDate:String(s.statusDate||'') });
  });
  return { list, skipped };
}
// 今の名簿と比べて、何が変わるかを調べる(まだ書き換えない)
function planRosterImport(incoming){
  const plan = { matched:[], add:[], update:[], gradeChange:[], toLeft:[], missing:[], linked:[], same:0, newClasses:[] };
  const used = new Set();
  const key = t => String(t||'').normalize('NFKC').replace(/\s/g,'');
  const samePerson = (s,n) => key(s.name)===key(n.name) || (key(s.kana)!=='' && key(s.kana)===key(n.kana));
  const free = f => state.students.filter(s=>!used.has(s.id) && f(s));
  // 番号で決まる生徒を先に全員決める(あとの「氏名で探す」で、ほかの生徒の分を取ってしまわないように)
  const byManage = new Map();
  incoming.forEach(n=>{
    // 以前の名簿は、変わらない番号が学籍番号の欄に入っていた(名簿の元で生徒管理番号に移った)ので、そちらとも比べる
    const s = n.manageNo ? free(s=>s.manageNo===n.manageNo)[0] || free(s=>!s.manageNo && s.studentNo===n.manageNo)[0]
      : free(s=>s.studentNo && s.studentNo===n.studentNo)[0];   // 名簿の元がまだ生徒管理番号のない版のとき(今までどおり)
    if(s){ used.add(s.id); byManage.set(n, s); }
  });
  incoming.forEach(n=>{
    let s = byManage.get(n);
    // まだ生徒管理番号を持っていない生徒を、はじめてつなぐとき: 学籍番号と氏名(かふりがな)が同じ、または、同じ学年でその氏名が1人だけ
    if(!s && n.manageNo){
      s = free(x=>!x.manageNo && x.studentNo && x.studentNo===n.studentNo && samePerson(x,n))[0];
      if(!s && n.status==='在籍'){
        const c = free(x=>!x.manageNo && x.studentNo && x.grade===n.grade && key(x.name)===key(n.name));
        if(c.length===1 && incoming.filter(y=>y.grade===n.grade && key(y.name)===key(n.name)).length===1) s = c[0];
      }
    }
    // 学籍番号のない生徒(以前に貼り付けた名簿)は、学年・組・番号・氏名がすべて同じときだけ同じ生徒とみなしてつなぐ
    if(!s && n.status==='在籍'){
      s = state.students.find(x=>!x.studentNo && !used.has(x.id) && x.grade===n.grade && x.cls===n.cls && x.no===n.no && x.name.replace(/\s/g,'')===n.name.replace(/\s/g,''));
      if(s) plan.linked.push({ s, n });
    }
    if(!s){ if(n.status==='在籍') plan.add.push(n); return; }
    used.add(s.id);
    plan.matched.push({ s, n });
    const was = isEnrolled(s);
    if(was && n.status!=='在籍'){ plan.toLeft.push({ s, n }); return; }
    if(n.status!=='在籍'){ if(s.status!==n.status) plan.update.push({ s, n }); else plan.same++; return; }
    if(s.grade!==n.grade) plan.gradeChange.push({ s, n });
    if(s.grade!==n.grade || s.cls!==n.cls || s.no!==n.no || s.name!==n.name || (s.kana||'')!==n.kana || !was) plan.update.push({ s, n }); else plan.same++;
  });
  // 名簿の元にいない、在籍のままの生徒(消さずに印を付ける)
  state.students.forEach(s=>{ if(!used.has(s.id) && isEnrolled(s)) plan.missing.push(s); });
  // 設定のクラスの数より大きい組がある
  incoming.filter(n=>n.status==='在籍').forEach(n=>{
    const g = state.meta.grades.find(x=>x.grade===n.grade);
    if(!g || n.cls > g.classes) plan.newClasses.push(n.grade+'年'+n.cls+'組');
  });
  plan.newClasses = [...new Set(plan.newClasses)];
  return plan;
}
function applyRosterImport(plan, fileName){
  // 変わらない生徒にも番号を書く(次からは生徒管理番号だけで見分けられるように)
  plan.matched.forEach(({ s, n })=>{ if(n.manageNo) s.manageNo = n.manageNo; s.studentNo = n.studentNo; });
  plan.add.forEach(n=> state.students.push({ id:newId('st'), manageNo:n.manageNo, studentNo:n.studentNo, grade:n.grade, cls:n.cls, no:n.no, name:n.name, kana:n.kana, status:'在籍', statusDate:'' }));
  plan.update.concat(plan.toLeft).forEach(({ s, n })=>{
    s.studentNo = n.studentNo; s.name = n.name; s.kana = n.kana; s.status = n.status; s.statusDate = n.statusDate;
    if(n.status==='在籍'){ s.grade = n.grade; s.cls = n.cls; s.no = n.no; }   // 転出・卒業の生徒は、いたときの学年・組・番号のまま残す
  });
  plan.missing.forEach(s=>{ s.status = '名簿の元にいない'; });
  // クラスの数を、名簿に合わせて増やす(減らすことはしない)
  plan.newClasses.forEach(t=>{
    const gc = parseClassName(t); if(!gc) return;
    while(state.meta.grades.length < gc.grade) state.meta.grades.push({ grade:state.meta.grades.length+1, classes:1 });
    const g = state.meta.grades.find(x=>x.grade===gc.grade); g.classes = Math.max(g.classes, gc.cls);
  });
  if(plan.newClasses.length) refreshExams();
  state.meta.rosterSource = { fileName, importedAt:new Date().toISOString() };
}
function rosterPlanHtml(plan, skipped){
  const sl = s => esc(s.grade+'年'+s.cls+'組'+s.no+'番 '+s.name);
  const nl = n => esc(n.grade+'年'+n.cls+'組'+n.no+'番 '+n.name);
  const box = (title, items, cls) => items.length ? '<div class="plan-box '+(cls||'')+'"><b>'+title+'('+items.length+'人)</b><ul>'+items.slice(0,12).map(x=>'<li>'+x+'</li>').join('')+(items.length>12?'<li>ほか '+(items.length-12)+'人</li>':'')+'</ul></div>' : '';
  let h = '<p>'+CONFIG.rosterAppName+'アプリの名簿と比べた結果です。よければ「決定」を押してください。</p>';
  if(plan.gradeChange.length) h += '<div class="plan-box warn"><b>⚠ 学年が変わる生徒が '+plan.gradeChange.length+'人います。</b><p>'+CONFIG.rosterAppName+'アプリで年度更新(進級)をしたあとの名簿かもしれません。このデータファイルは '+state.meta.fiscalYear+'年度のものです。新しい年度の名簿は、新しい年度のデータファイルを作ってから読み込んでください。</p></div>';
  h += box('新しく加わる生徒(転入など)', plan.add.map(nl))
    + box('組・番号・氏名・ふりがななどが変わる生徒', plan.update.map(({s,n})=>sl(s)+' → '+(n.status==='在籍' ? nl(n) : esc(n.status))+((s.kana||'')!==n.kana ? '(ふりがな：'+esc(n.kana||'なし')+')' : '')))
    + box('転出・卒業になる生徒(記録は残し、点数の入力などからは外します)', plan.toLeft.map(({s,n})=>sl(s)+' → '+esc(n.status)+(n.statusDate?'('+esc(n.statusDate)+')':'')))
    + box('名簿の元にいない生徒(消さずに印を付けます。'+CONFIG.rosterAppName+'アプリで確かめてください)', plan.missing.map(sl), 'warn')
    + box('番号をつないだ生徒(以前に貼り付けた名簿と、学年・組・番号・氏名が同じ)', plan.linked.map(({n})=>nl(n)))
    + box('読み込めなかった生徒', skipped.map(esc), 'warn')
    + (plan.newClasses.length ? '<div class="plan-box"><b>クラスの数を増やします：</b>'+esc(plan.newClasses.join('、'))+'</div>' : '')
    + '<p class="hint">変わらない生徒：'+plan.same+'人</p>';
  return h;
}
async function importRosterFrom(file, note){
  let obj;
  try{ obj = parseDataText(await file.text()); }catch(e){ alert('ファイルを読めませんでした。'+CONFIG.rosterAppName+'アプリのデータファイル(「'+CONFIG.rosterAppName+'_YYYY年度.js」)を選んでください。\n'+e.message); return; }
  let res;
  try{ res = readAccountManagerRoster(obj); }catch(e){ alert(e.message); return; }
  if(!res.list.some(n=>n.status==='在籍')){ alert('在籍している生徒が見つかりませんでした。\n'+(res.skipped.length ? '生徒管理番号やクラスが入っているか、'+CONFIG.rosterAppName+'アプリで確かめてください。' : '')); return; }
  const plan = planRosterImport(res.list);
  $('fmTitle').textContent = CONFIG.rosterAppName+'アプリの名簿を読み込む';
  $('fmBody').innerHTML = '<p class="hint">読み込むファイル：'+esc(file.name)+'</p>'+(note ? '<div class="plan-box warn">'+note+'</div>' : '')+rosterPlanHtml(plan, res.skipped);
  formCallback = ()=>{
    if(!editing) return;
    applyRosterImport(plan, file.name);
    markDirty(); renderAll();
  };
  openOverlay('formOverlay');
}
// 名簿のフォルダ(名簿・アカウント管理アプリのデータのフォルダ)から、名簿のファイルを決める。
// 共通ルールは「一番新しい年度」。ただし、このファイルと同じ年度の名簿があればそちらを使う
// (年度末に相手が新しい年度のファイルを作ったあとでも、今の年度のファイルに進級後の名簿を入れてしまわないように)。
// 窓口(runServerTask)を通して読む。名簿のフォルダの一覧を見るのは、このボタンを押したときだけ
async function readRosterFromDir(dir){
  let files, file = null;
  const fy = state.meta.fiscalYear;
  let pick = null, same = null;
  try{
    await runServerTask('名簿のフォルダを読む', async ()=>{
      files = await findYearFiles(dir, CONFIG.rosterAppName, ['js','json']);   // 以前の .json も読む
      if(!files.length) return;
      same = files.find(f=>f.fy===fy); pick = same || files[0];
      const f = await pick.h.getFile();
      file = new File([await f.text()], f.name);   // 中身はここで読んでおく(窓口の外で共有サーバーを読まないように)
    });
  }catch(e){ alert(serverErrText(e, '名簿のフォルダ「'+dir.name+'」を開けませんでした。', '共有サーバーにつながっているか確かめるか、「名簿のフォルダを選ぶ」で選び直してください。')); return; }
  if(!files.length){
    alert('名簿のフォルダ「'+dir.name+'」に、「'+CONFIG.rosterAppName+'_YYYY年度.js」の名前のファイルが見つかりませんでした。\n\n'+CONFIG.rosterAppName+'アプリのデータのフォルダを選んでいるか、そのアプリで新しい名前で保存し直してあるか確かめてください。\n(「名簿のファイルを選んで読み込む」で、ファイルを直接選ぶこともできます)');
    return;
  }
  const note = same ? '' : '⚠ '+fy+'年度の名簿のファイルがないので、'+pick.fy+'年度のもの(一番新しい年度)を読み込みます。このデータファイルは '+fy+'年度のものです。';
  await importRosterFrom(file, note);
}
// 名簿のフォルダを選ぶ(パソコン・ブラウザごとに一度。IndexedDB に覚える)
ACTIONS.chooseRosterDir = async ()=>{
  if(!editing) return;
  if(!('showDirectoryPicker' in window)){ alert('このブラウザでは、フォルダを選べません。Chrome か Edge で開いてください。'); return; }
  let dir, startIn; try{ startIn = (await idbGet('rosterDir')) || dataDir || undefined; }catch(e){}
  try{ dir = await window.showDirectoryPicker({ id:'em-roster', mode:'read', ...(startIn ? { startIn } : {}) }); }
  catch(e){ if(e.name!=='AbortError') alert('フォルダを選べませんでした。\n'+e.message); return; }
  try{ await idbSet('rosterDir', dir); }catch(e){}
  await readRosterFromDir(dir);
};
ACTIONS.importRoster = async ()=>{
  if(!editing) return;
  try{
    if(supportsFSA){
      let startIn; try{ startIn = (await idbGet('rosterDir')) || undefined; }catch(e){}
      const [h] = await window.showOpenFilePicker({ id:'em-rosterfile', types:[{ description:CONFIG.rosterAppName+'アプリの名簿', accept:{'text/javascript':['.js'], 'application/json':['.json','.dat']} }], ...(startIn?{startIn}:{}) });
      let file;
      try{ file = await runServerTask('名簿のファイルを読む', async ()=>{ const f = await h.getFile(); return new File([await f.text()], f.name); }); }
      catch(e){ alert(serverErrText(e, '名簿のファイルを読めませんでした。')); return; }
      await importRosterFrom(file);
    } else {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.js,.json,.dat';
      inp.onchange = ()=>{ if(inp.files[0]) importRosterFrom(inp.files[0]); };
      inp.click();
    }
  }catch(e){ if(e.name!=='AbortError') alert('開けませんでした。\n'+e.message); }
};
// 名簿を読み直す。まず <script src="../account-manager/名簿・アカウント管理_YYYY年度.js"> で読む(共有サーバーでも apps/ と同じ並びに置くので、
// フォルダを選ばずに読める)。このデータファイルと同じ年度 → 来年度・今年度・前年度 の順に試す。
// 読めないとき(並びが違う・相手がまだ .js にしていない)は、覚えている名簿のフォルダから読む。まだ選んでいなければ、フォルダを選んでもらう。
async function readRosterByScript(){
  const fy = state.meta.fiscalYear, cur = currentFiscalYear();
  const years = [fy, cur+1, cur, cur-1].filter((y,i,a)=>a.indexOf(y)===i);
  const found = [];
  // 窓口を通す。1つ読み終わって(返事が来て)から次の年度を試す
  await runServerTask('名簿の読み込み', async ()=>{
    for(const y of years){
      const name = CONFIG.rosterAppName+'_'+y+'年度.js';
      const o = await loadScriptData(CONFIG.rosterDir+'/'+name);
      if(o){ found.push({ y, name, o }); if(y===fy) break; }
    }
  }, CONFIG.scriptLoadTimeoutMs*years.length);
  if(!found.length) return false;
  const same = found.find(f=>f.y===fy), pick = same || found.sort((a,b)=>b.y-a.y)[0];
  const note = same ? '' : '⚠ '+fy+'年度の名簿のファイルがないので、'+pick.y+'年度のもの(一番新しい年度)を読み込みます。このデータファイルは '+fy+'年度のものです。';
  await importRosterFrom(new File([JSON.stringify(pick.o)], pick.name), note);
  return true;
}
ACTIONS.reloadRoster = async ()=>{
  if(!editing) return;
  if(serverIsBusy()){ alert(serverBusyMessage()); return; }
  try{ if(await readRosterByScript()) return; }
  catch(e){ if(e.serverBusy || e.serverTimeout){ alert(e.message); return; } }   // 混み合い・時間切れのときは、フォルダからも読みに行かない
  let dir; try{ dir = await idbGet('rosterDir'); }catch(e){}
  if(!dir){ ACTIONS.chooseRosterDir(); return; }
  if(!(await hasPerm(dir, 'read', true))) return;
  await readRosterFromDir(dir);
};

TABS.roster = { render(){
  const gs = grades();
  if(!gs.includes(view.rosterGrade)) view.rosterGrade = gs[0];
  const g = view.rosterGrade, src = state.meta.rosterSource;
  const list = state.students.filter(s=>s.grade===g).sort((a,b)=> (isEnrolled(a)?0:1)-(isEnrolled(b)?0:1) || sortStudents(a,b));
  const counts = gs.map(x=>x+'年 '+state.students.filter(s=>s.grade===x && isEnrolled(s)).length+'人').join('　');
  const noLink = state.students.filter(s=>!s.studentNo && !s.manageNo).length;
  let rows = '', lastCls = null;
  list.forEach(s=>{
    const on = isEnrolled(s);
    rows += '<tr class="'+(on?'':'left')+(on && lastCls!==null && lastCls!==s.cls ? ' sep' : '')+'"><td class="c">'+esc(s.studentNo||'')+'</td><td class="c">'+s.cls+'</td><td class="c">'+s.no+'</td><td class="nowrap">'+esc(s.name)+'</td><td class="nowrap kana">'+esc(s.kana||'')+'</td>'
      + '<td class="nowrap">'+(on ? '在籍' : '<b>'+esc(s.status)+'</b>'+(s.statusDate?' '+esc(s.statusDate):''))+'</td></tr>';
    if(on) lastCls = s.cls;
  });
  const rn = esc(CONFIG.rosterAppName);
  $('tab-roster').innerHTML = '<section class="roster-src"><h2>名簿の元('+rn+'アプリ)</h2>'
    + '<p>生徒の名簿は、<b>'+rn+'アプリの名簿</b>(そのアプリのフォルダの「'+rn+'_'+state.meta.fiscalYear+'年度.js」)から読み込みます。転入・転出・クラス替えなど名簿を直すときは、<b>'+rn+'アプリで直してから</b>、ここで「名簿を読み直す」を押してください。生徒は、卒業まで変わらない「生徒管理番号」で見分けるので、組や番号が変わっても点数や配慮の記録はずれません。</p>'
    + '<p class="hint">最後に読み込んだ名簿：'+(src ? esc(src.fileName)+'('+new Date(src.importedAt).toLocaleString('ja-JP')+')' : 'まだ読み込んでいません')
    + '<br>共有サーバーで、このアプリと'+rn+'アプリのフォルダが並んでいれば、そのまま読めます。読めないときは、'+rn+'アプリのフォルダを選びます(このパソコン・ブラウザで一度)。この年度の名簿のファイルがなければ、一番新しい年度のものを読みます。</p>'
    + (editing ? '<div class="line"><button class="primary" data-act="reloadRoster">名簿を読み直す</button><button data-act="chooseRosterDir">名簿のフォルダを選ぶ</button><button data-act="importRoster">名簿のファイルを選んで読み込む</button></div>'
      : '<p class="hint warn-text">名簿を読み込むには、上の「✏ 編集する」を押してください。</p>')
    + (noLink ? '<p class="warn-text">番号がまだ付いていない生徒が '+noLink+'人います(以前に貼り付けた名簿)。名簿を読み込むと、学年・組・番号・氏名が同じ生徒に番号を付けてつなぎます。</p>' : '')
    + '</section>'
    + '<div class="toolbar"><span class="seg">'+gs.map(x=>'<button data-act="rosterGrade" data-g="'+x+'"'+(x===g?' class="active"':'')+'>'+x+'年</button>').join('')+'</span>'
    + '<span class="hint">在籍：'+counts+'</span></div>'
    + '<div class="scroll-x"><table class="grid roster" data-stick="4"><thead><tr><th>学籍番号</th><th>組</th><th>番号</th><th>氏名</th><th>ふりがな</th><th>在籍状況</th></tr></thead><tbody>'
    + (rows || '<tr><td colspan="6" class="hint">'+g+'年の名簿はまだありません。上の「名簿のファイルを選んで読み込む」で読み込んでください。</td></tr>') + '</tbody></table></div>'
    + '<p class="hint">転出・卒業などの生徒は、点数などの記録を残すため、名簿の下に灰色で残します。点数の入力・出欠記録用紙・個票の対象からは外します。</p>';
}};
ACTIONS.rosterGrade = el=>{ view.rosterGrade = +el.dataset.g; savePref(); renderAll(); };
