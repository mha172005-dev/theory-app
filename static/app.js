const $ = (sel, root=document) => root.querySelector(sel);
const $$ = (sel, root=document) => Array.from(root.querySelectorAll(sel));


/* GitHub Pages static backend shim: replaces FastAPI/SQLite with localStorage + static JSON files. */
(function(){
  const originalFetch = window.fetch.bind(window);
  const STORE_KEY = 'theory_naeem_static_store_v1';
  const DATA = {loaded:false, questions:[], tree:{}, materials:{}, sentences:{}, byId:{}, byNumber:{}, leafInfos:[], leafByCode:{}, questionGroups:{}};
  const LICENSE_TYPES = [
    ['B','خصوصي'], ['A','دراجة نارية'], ['1','تراكتور'], ['C1','شحن خفيف'], ['C','شاحنة ثقيلة'], ['D','عمومي']
  ];
  const VALID_LICENSE_CODES = new Set(LICENSE_TYPES.map(x=>x[0]));
  const LICENSE_DISPLAY_CODES = { '1':['1'], 'A':['A'], 'B':['B'], 'C1':['C1'], 'C':['C1','C'], 'D':['B','D'] };
  const GENERAL_LICENSE_CODES = new Set(['B','C1','A','1']);
  const STATUS_WRONG = 'خطأ';
  const STATUS_ONCE_CORRECT = 'صح';
  const STATUS_MASTERED = 'صحيح';
  const APP_NAME = 'معلم السواقة نعيم الغول';
  const ANSWER_LETTERS = ['أ','ب','ج','د'];

  function nowIso(){ return new Date().toISOString().slice(0,19); }
  function todayIso(){ return new Date().toISOString().slice(0,10); }
  function normalizeText(v){ return String(v || '').replace(/\s+/g,' ').trim().replace(/ـ/g,''); }
  function safeUsername(username){ return String(username || '').trim().replace(/\s+/g,'_').replace(/[^A-Za-z0-9_\-\u0600-\u06FF]/g,''); }
  function parseBody(init){ try{return JSON.parse(init && init.body ? init.body : '{}') || {};}catch{return {};} }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function shuffle(arr){ for(let i=arr.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [arr[i],arr[j]]=[arr[j],arr[i]]; } return arr; }
  function makeToken(){ return 'static_' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  function parseDate(v){ if(!v) return null; const d = new Date(String(v)); return isNaN(+d) ? null : d; }
  function hoursSince(dateString){ const d = parseDate(dateString); return d ? (Date.now() - d.getTime()) / 36e5 : Infinity; }
  function wrongQuestionsOutOf30(correctCount, answeredCount){ if(answeredCount <= 0) return 0; const wrong = Math.max(0, answeredCount - correctCount); return Math.min(30, Math.ceil((wrong * 30) / answeredCount)); }
  function progressPercent(count,total){ if(!total) return 0; let pct=Math.min(100, count/total*100); if(count>0 && pct<0.1) return 0.1; pct=Math.round(pct*10)/10; return Number.isInteger(pct)?Math.trunc(pct):pct; }
  function pctOf(value,total){ return total ? Math.round(value/total*100) : 0; }

  function loadStore(){
    try{
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      parsed.users = parsed.users || {};
      parsed.tokens = parsed.tokens || {};
      return parsed;
    }catch{ return {users:{}, tokens:{}}; }
  }
  function saveStore(store){ localStorage.setItem(STORE_KEY, JSON.stringify(store)); }
  function getHeader(headers, name){
    if(!headers) return '';
    if(headers instanceof Headers) return headers.get(name) || headers.get(name.toLowerCase()) || '';
    return headers[name] || headers[name.toLowerCase()] || '';
  }
  function authToken(init){
    const auth = getHeader(init && init.headers, 'Authorization');
    return auth && String(auth).toLowerCase().startsWith('bearer ') ? String(auth).slice(7).trim() : '';
  }
  function requireUser(init){
    const store = loadStore();
    const token = authToken(init);
    const username = store.tokens[token];
    if(!token || !username || !store.users[username]) throw {status:401, detail:'تسجيل الدخول مطلوب'};
    return {store, username, user:store.users[username], token};
  }
  function isGuest(user){ return String(user.username || '').startsWith('guest_'); }
  function requireRegistered(user){ if(isGuest(user)) throw {status:403, detail:'هذا الدخول مخصص لعرض المادة العامة فقط. للتدرب والإنجازات سجّل كطالب.'}; }

  function jsonResponse(obj, status=200){ return new Response(JSON.stringify(obj), {status, headers:{'Content-Type':'application/json; charset=utf-8'}}); }
  function textResponse(text, type='text/plain; charset=utf-8', status=200){ return new Response(text, {status, headers:{'Content-Type':type}}); }
  function errorResponse(err){ return jsonResponse({detail:err.detail || err.message || 'خطأ غير معروف'}, err.status || 500); }

  function normalizeQuestion(row){
    const q = Object.assign({}, row || {});
    const number = q.number ?? q['מספר שאלה'] ?? q.id ?? '';
    const n = Number(number);
    q.number = Number.isFinite(n) && String(number).trim() !== '' ? n : number;
    q.id = String(q.id || q.number || number);
    if(!Array.isArray(q.choices)){
      const keys = ['תשובה א','תשובה ב','תשובה ג','תשובה ד'];
      q.choices = keys.map((k,i)=> q[k] ? {key:ANSWER_LETTERS[i], text:String(q[k])} : null).filter(Boolean);
    }
    q.choices = (q.choices || []).map((c,i)=>({key:String(c.key || ANSWER_LETTERS[i] || ''), text:String(c.text || c.answer || '')})).filter(c=>c.text);
    let correctKey = String(q.correct_key || q['תשובה נכונה'] || '').trim();
    let correctText = String(q.correct_answer || q['תשובה נכונה טקסט'] || '').trim();
    if(correctKey && !correctText){ const found = q.choices.find(c=>c.key===correctKey); correctText = found ? found.text : ''; }
    if(correctText && !correctKey){ const norm = normalizeText(correctText); const found = q.choices.find(c=>normalizeText(c.text)===norm); correctKey = found ? found.key : ''; }
    q.correct_key = correctKey;
    q.correct_answer = correctText || ((q.choices.find(c=>c.key===correctKey) || {}).text || '');
    q.choices_visible = q.choices_visible !== false;
    q.has_visible_correct_answer = !!(q.correct_key || q.correct_answer);
    return q;
  }
  function questionNumberKey(q){ const n = Number(q.number ?? q.id); return Number.isFinite(n) ? n : String(q.number ?? q.id); }
  async function loadData(){
    if(DATA.loaded) return DATA;
    const [questionsPayload, tree, materials, sentences] = await Promise.all([
      originalFetch('data/theory_questions.json').then(r=>r.json()),
      originalFetch('data/tree_structure.json').then(r=>r.json()),
      originalFetch('data/read_me.json').then(r=>r.json()),
      originalFetch('data/sentences.json').then(r=>r.json()).catch(()=>({}))
    ]);
    const rows = Array.isArray(questionsPayload) ? questionsPayload : (questionsPayload.questions || questionsPayload.rows || []);
    DATA.questions = rows.map(normalizeQuestion).sort((a,b)=>{
      const ka=questionNumberKey(a), kb=questionNumberKey(b);
      return typeof ka === 'number' && typeof kb === 'number' ? ka-kb : String(ka).localeCompare(String(kb));
    });
    DATA.tree = tree || {};
    DATA.materials = materials || {};
    DATA.sentences = sentences || {};
    DATA.byId = {}; DATA.byNumber = {}; DATA.leafInfos = []; DATA.leafByCode = {}; DATA.questionGroups = {};
    for(const q of DATA.questions){ DATA.byId[String(q.id)] = q; DATA.byNumber[String(q.number)] = q; }
    for(const [topic, subs] of Object.entries(DATA.tree || {})){
      if(!subs || typeof subs !== 'object') continue;
      for(const [subtopic, arr] of Object.entries(subs)){
        if(!Array.isArray(arr)) continue;
        for(const leaf of arr){
          if(!leaf || typeof leaf !== 'object') continue;
          const name = String(leaf.name || leaf.title || '').trim();
          const ids = (leaf.question_ids || []).map(x=>String(x));
          const group_code = [topic, subtopic, name].join(' > ');
          const info = {topic, subtopic, name, path:[topic,subtopic,name], group_code, question_ids:ids, section_title:topic};
          DATA.leafInfos.push(info); DATA.leafByCode[group_code] = info;
          for(const qid of ids){ (DATA.questionGroups[String(qid)] = DATA.questionGroups[String(qid)] || new Set()).add(group_code); }
        }
      }
    }
    DATA.loaded = true;
    return DATA;
  }

  function parseLicenseCodes(value){
    if(!value) return new Set();
    return new Set(String(value).split(/[\\\/،,]+/).map(s=>s.trim()).filter(Boolean));
  }
  function questionLicenseCodes(q){ return parseLicenseCodes(q['סוג רישיון'] || q.license || q.license_codes || ''); }
  function questionVisibleForLicense(q, licenseCode){
    if(!licenseCode || !VALID_LICENSE_CODES.has(licenseCode)) return true;
    const qcodes = questionLicenseCodes(q);
    if(!qcodes.size) return true;
    let general = true; for(const c of GENERAL_LICENSE_CODES){ if(!qcodes.has(c)) { general=false; break; } }
    if(general) return true;
    const allowed = new Set(LICENSE_DISPLAY_CODES[licenseCode] || [licenseCode]);
    for(const c of qcodes){ if(allowed.has(c)) return true; }
    return false;
  }

  function imageNameCandidates(value){
    let raw = String(value || '').trim(); if(!raw) return [];
    try{ raw = decodeURIComponent(raw); }catch{}
    raw = raw.replace(/\\/g,'/').split('?',1)[0].split('#',1)[0].replace(/^\/+|\/+$/g,'');
    const name = (raw.split('/').filter(Boolean).pop() || '').trim(); if(!name) return [];
    const dot = name.lastIndexOf('.');
    const stem = dot >= 0 ? name.slice(0,dot) : name;
    const suffix = dot >= 0 ? name.slice(dot) : '.jpg';
    const suffixes = Array.from(new Set([suffix, suffix.toLowerCase(), suffix.toUpperCase(), '.jpg','.JPG','.jpeg','.JPEG','.png','.PNG','.webp','.WEBP']));
    const out = [name];
    if(raw && !/^https?:\/\//i.test(raw)){
      const parts = raw.split('/').filter(p=>p && p.toLowerCase() !== 'images');
      if(parts.length) out.push(parts.join('/'));
    }
    const m = stem.match(/(\d{3,5})/);
    if(m){
      for(const ext of suffixes){ out.push(`${m[1]}${ext}`, `TQ_PIC_${m[1]}${ext}`, `tq_pic_${m[1]}${ext}`); }
    }
    if(stem.toUpperCase().startsWith('TQ_PIC_')){
      const num = stem.slice(7); if(num){ for(const ext of suffixes) out.push(`${num}${ext}`); }
    }
    return Array.from(new Set(out));
  }
  function theoryImageNumber(value){
    const m = String(value || '').match(/(\d{3,5})/);
    return m ? m[1] : '';
  }
  function theoryGovImageUrlCandidates(numberText){
    const num = theoryImageNumber(numberText);
    if(!num) return [];
    const n = Number(num);
    const folders = [];
    if(n >= 3974 && n <= 3986) folders.push('tq_pic_03');
    if(n >= 3527 && n <= 3973) folders.push('tq_pic_02');
    folders.push('tq_pic_01', 'tq_pic_02', 'tq_pic_03');
    return Array.from(new Set(folders)).map(folder=>`https://www.gov.il/BlobFolder/generalpage/${folder}/he/TQ_PIC_${num}.jpg`);
  }
  function oldTheoryImageUrlCandidates(value){
    const num = theoryImageNumber(value);
    return num ? [`https://tqpic.mot.gov.il/${num}.jpg`, `http://tqpic.mot.gov.il/${num}.jpg`] : [];
  }
  function externalImageUrlCandidates(value){
    const raw = String(value || '').trim();
    if(!raw) return [];
    const urls = [];
    const old = raw.match(/^http:\/\/tqpic\.mot\.gov\.il\/(\d{3,5})\.(?:jpg|jpeg|png|webp)(?:[?#].*)?$/i);
    if(old){
      urls.push(...theoryGovImageUrlCandidates(old[1]));
      urls.push(raw.replace(/^http:/i, 'https:'));
      urls.push(raw);
      return Array.from(new Set(urls));
    }
    if(/^https?:\/\//i.test(raw)){
      if(/^http:\/\//i.test(raw)) urls.push(raw.replace(/^http:/i, 'https:'));
      urls.push(raw);
      urls.push(...theoryGovImageUrlCandidates(raw));
      return Array.from(new Set(urls));
    }
    return Array.from(new Set([...theoryGovImageUrlCandidates(raw), ...oldTheoryImageUrlCandidates(raw)]));
  }
  function imageUrlsForValue(value){
    const raw = String(value || '').trim(); if(!raw) return [];
    const externalUrls = externalImageUrlCandidates(raw);
    const localFallbackUrls = imageNameCandidates(raw).map(name=>'images/' + name.split('/').map(encodeURIComponent).join('/'));
    return Array.from(new Set([...externalUrls, ...localFallbackUrls]));
  }
  function questionImageUrls(q){
    const values = [q.image || q['תמונה'] || '', q.image_remote_url || '', q.image_path || q['נתיב תמונה'] || '', q.image_file || q['קובץ תמונה'] || ''];
    return Array.from(new Set(values.flatMap(imageUrlsForValue)));
  }
  function imageFileFromQuestion(q){
    for(const k of ['image_file','קובץ תמונה']) if(q[k]) return String(q[k]).split(/[\\/]/).pop();
    const p = q.image_path || q['נתיב תמונה'] || ''; if(p) return String(p).split(/[\\/]/).pop();
    const u = q.image || q['תמונה'] || ''; if(u) return String(u).split(/[\\/]/).pop();
    return '';
  }
  function getState(user, qid){ return (user.states && user.states[String(qid)]) ? user.states[String(qid)] : {}; }
  function ensureState(user, qid){
    user.states = user.states || {};
    qid = String(qid);
    if(!user.states[qid]) user.states[qid] = {status:'', ever_wrong:0, last_answered_at:null, last_correct_at:null, favorite:0, tree_path:''};
    return user.states[qid];
  }
  function publicQuestion(q, includeAnswer=false, qState=null){
    const qid = String(q.id);
    const urls = questionImageUrls(q);
    const paths = DATA.questionGroups[qid] ? Array.from(DATA.questionGroups[qid]).sort() : [];
    const payload = {
      id: qid, number:q.number, question:q.question || '', topic:q.topic || '', subtopic:q.subtopic || '', group_code:q.group_code || '',
      tree_paths: paths, image_file:imageFileFromQuestion(q), image_url:urls[0] || '', image_urls:urls,
      image_remote_url:q.image || q['תמונה'] || '', image_description:q.image_description || q['מה רואים בתמונה'] || q.what_seen || '',
      choices:q.choices || [], explanation:q.explanation || '', status:(qState || {}).status || '', favorite:!!((qState || {}).favorite)
    };
    if(includeAnswer){ payload.correct_key = q.correct_key || ''; payload.correct_answer = q.correct_answer || ''; }
    return payload;
  }

  function treeWithCounts(licenseCode, user){
    const result = {};
    const states = (user && user.states) || {};
    for(const [topic, subs] of Object.entries(DATA.tree || {})){
      const topicOut = {};
      for(const [subtopic, leaves] of Object.entries(subs || {})){
        const outLeaves = [];
        for(const leaf of (Array.isArray(leaves) ? leaves : [])){
          const name = String(leaf.name || leaf.title || '');
          const ids = (leaf.question_ids || []).map(x=>String(x));
          const visible = [];
          const counts = {total:0, new:0, wrong:0, once_correct:0, mastered:0, favorite:0};
          for(const qid of ids){
            const q = DATA.byId[qid] || DATA.byNumber[qid];
            if(!q || !questionVisibleForLicense(q, licenseCode)) continue;
            visible.push(qid);
            const rec = states[String(q.id)] || {};
            counts.total++;
            if(rec.status === STATUS_WRONG) counts.wrong++;
            else if(rec.status === STATUS_ONCE_CORRECT) counts.once_correct++;
            else if(rec.status === STATUS_MASTERED) counts.mastered++;
            else counts.new++;
            if(rec.favorite) counts.favorite++;
          }
          if(counts.total) outLeaves.push({name, group_code:[topic,subtopic,name].join(' > '), question_ids:visible, counts});
        }
        if(outLeaves.length) topicOut[subtopic] = outLeaves;
      }
      if(Object.keys(topicOut).length) result[topic] = topicOut;
    }
    return result;
  }

  const PUBLIC_SKIP = new Set(['مادة','ملخص','نصائح','صور','images','image']);
  function publicMaterialLeaves(node, path){
    if(!node || typeof node !== 'object') return [];
    if(node['مادة']) return [{name:path[path.length-1] || 'مادة', group_code:path.join(' > '), question_ids:[], counts:{total:1,new:1,wrong:0,once_correct:0,mastered:0,favorite:0}}];
    let leaves = [];
    for(const [key, child] of Object.entries(node)){
      if(PUBLIC_SKIP.has(key) || !child || typeof child !== 'object') continue;
      leaves = leaves.concat(publicMaterialLeaves(child, path.concat([String(key)])));
    }
    return leaves;
  }
  function publicMaterialTree(){
    const result = {};
    for(const [topic, topicNode] of Object.entries(DATA.materials || {})){
      if(!topicNode || typeof topicNode !== 'object') continue;
      const subMap = {};
      for(const [subtopic, subNode] of Object.entries(topicNode)){
        if(PUBLIC_SKIP.has(subtopic) || !subNode || typeof subNode !== 'object') continue;
        const leaves = publicMaterialLeaves(subNode, [String(topic), String(subtopic)]);
        if(leaves.length) subMap[String(subtopic)] = leaves;
      }
      if(Object.keys(subMap).length) result[String(topic)] = subMap;
    }
    return result;
  }

  function visibleIdsForLicense(licenseCode){ return DATA.questions.filter(q=>questionVisibleForLicense(q, licenseCode)).map(q=>String(q.id)); }
  function dashboard(user){
    const license = user.license_degree;
    const visibleIds = visibleIdsForLicense(license);
    const states = user.states || {};
    const hist = user.history || [];
    const today = todayIso();
    const latestToday = {};
    hist.filter(h=>String(h.answered_at || '').slice(0,10) === today).forEach(h=>{ latestToday[String(h.question_id)] = h; });
    const todayRows = Object.values(latestToday);
    const statusCounts = {new:0, wrong:0, once_correct:0, mastered:0, favorite:0, answered:0};
    for(const rec of Object.values(states)){
      if(rec.status === STATUS_WRONG){ statusCounts.wrong++; statusCounts.answered++; }
      else if(rec.status === STATUS_ONCE_CORRECT){ statusCounts.once_correct++; statusCounts.answered++; }
      else if(rec.status === STATUS_MASTERED){ statusCounts.mastered++; statusCounts.answered++; }
      if(rec.favorite) statusCounts.favorite++;
    }
    statusCounts.new = Math.max(0, visibleIds.length - statusCounts.answered);
    const cumulativeAnswered = statusCounts.answered;
    const cumulativeCorrectLike = statusCounts.once_correct + statusCounts.mastered;
    const cumulativeWrong = statusCounts.wrong;
    const cumulativeSuccess = cumulativeAnswered ? Math.round(cumulativeCorrectLike/cumulativeAnswered*100) : 0;
    const todayAnswered = todayRows.length;
    const todayCorrect = todayRows.filter(h=>h.is_correct).length;
    const todayWrong = todayAnswered - todayCorrect;
    const todaySuccess = todayAnswered ? Math.round(todayCorrect/todayAnswered*100) : 0;
    const progressTotal = visibleIds.length || DATA.questions.length;
    const answeredProgress = progressPercent(statusCounts.answered, progressTotal);
    const masteredProgress = progressPercent(statusCounts.mastered, progressTotal);
    return {
      license_degree: license,
      total_visible: visibleIds.length,
      status_counts: statusCounts,
      total_answers: hist.length,
      registration_date: String(user.created_at || '').slice(0,10),
      cumulative: {
        registration_date:String(user.created_at || '').slice(0,10), total_answered:cumulativeAnswered, total_correct:cumulativeCorrectLike,
        total_wrong:cumulativeWrong, total_answer_events:hist.length, total_correct_events:hist.filter(h=>h.is_correct).length,
        success_percent:cumulativeSuccess, wrong_out_of_30:wrongQuestionsOutOf30(cumulativeCorrectLike, cumulativeAnswered),
        success_line:`النجاح التراكمي: ${cumulativeSuccess}% - (${wrongQuestionsOutOf30(cumulativeCorrectLike, cumulativeAnswered)} أسئلة خطأ)`
      },
      progress_percent: answeredProgress,
      answered_progress_percent: answeredProgress,
      mastered_progress_percent: masteredProgress,
      progress_answered_count: statusCounts.answered,
      progress_total_count: progressTotal,
      progress_text:`${answeredProgress}% (${statusCounts.answered}/${progressTotal})`,
      today:{
        date:today, answered:todayAnswered, correct:todayCorrect, wrong:todayWrong,
        once_correct:todayRows.filter(h=>h.status_after===STATUS_ONCE_CORRECT).length,
        mastered:todayRows.filter(h=>h.status_after===STATUS_MASTERED).length,
        success_percent:todaySuccess, wrong_out_of_30:wrongQuestionsOutOf30(todayCorrect, todayAnswered),
        success_line:`نسبة النجاح: ${todaySuccess}% - (${wrongQuestionsOutOf30(todayCorrect, todayAnswered)} أسئلة خطأ)`
      }
    };
  }
  function questionEligible(user, qid){
    const rec = getState(user, qid); const st = rec.status || '';
    if(st === STATUS_MASTERED) return false;
    if(st === STATUS_ONCE_CORRECT && hoursSince(rec.last_correct_at || rec.last_answered_at) < 24) return false;
    return true;
  }
  function fillPriority(user, qid){ const st = getState(user, qid).status || ''; if(st===STATUS_ONCE_CORRECT) return 0; if(st===STATUS_WRONG) return 1; return 2; }
  function questionsForGroupCodes(groupCodes, licenseCode){
    let ids = [];
    if(groupCodes && groupCodes.length){ for(const code of groupCodes){ const leaf = DATA.leafByCode[code]; if(leaf) ids = ids.concat(leaf.question_ids.map(String)); } }
    else ids = DATA.questions.map(q=>String(q.id));
    const seen = new Set(), out=[];
    for(const qid of ids){
      const q = DATA.byId[qid] || DATA.byNumber[qid]; if(!q) continue;
      const key = String(q.id); if(seen.has(key)) continue; seen.add(key);
      if(questionVisibleForLicense(q, licenseCode)) out.push(q);
    }
    return out;
  }
  function relevantExtraQuestions(groupCodes, licenseCode, used){
    const selectedTopics = new Set((groupCodes || []).filter(c=>c.includes(' > ')).map(c=>c.split(' > ',1)[0]));
    const same=[], other=[];
    for(const q of DATA.questions){
      const qid=String(q.id); if(used.has(qid) || !questionVisibleForLicense(q, licenseCode)) continue;
      const paths = DATA.questionGroups[qid] ? Array.from(DATA.questionGroups[qid]) : [q.group_code || ''];
      const mainTopics = new Set(paths.filter(Boolean).map(p=>p.split(' > ',1)[0]));
      let hit=false; for(const t of selectedTopics){ if(mainTopics.has(t)) {hit=true; break;} }
      (selectedTopics.size && hit ? same : other).push(q);
    }
    return shuffle(same).concat(shuffle(other));
  }
  function buildExamPool(user, groupCodes, mode, targetSize, allowFill){
    targetSize = Math.max(1, Math.min(100, Number(targetSize || 30)));
    let base = questionsForGroupCodes(groupCodes, user.license_degree);
    if(mode === 'errors') base = base.filter(q=>getState(user, q.id).status === STATUS_WRONG);
    if(mode === 'favorites') base = base.filter(q=>!!getState(user, q.id).favorite);
    base = base.filter(q=>q.choices_visible !== false && q.has_visible_correct_answer !== false);
    if(mode === 'exam') base = base.filter(q=>questionEligible(user, q.id));
    const buckets = {0:[],1:[],2:[]};
    for(const q of base) buckets[fillPriority(user, q.id)].push(q);
    let ordered=[]; for(const pr of [0,1,2]) ordered = ordered.concat(shuffle(buckets[pr]));
    const pool = ordered.slice(0,targetSize);
    const used = new Set(pool.map(q=>String(q.id)));
    if(allowFill && mode === 'exam' && pool.length < targetSize){
      const extras = relevantExtraQuestions(groupCodes, user.license_degree, used).filter(q=>questionEligible(user, q.id));
      const eb = {0:[],1:[],2:[]}; for(const q of extras) eb[fillPriority(user, q.id)].push(q);
      let eo=[]; for(const pr of [0,1,2]) eo = eo.concat(shuffle(eb[pr]));
      pool.push(...eo.slice(0, targetSize-pool.length));
    }
    return pool.slice(0,targetSize);
  }

  function childItems(node){
    return Object.entries(node || {}).filter(([k,v])=>!PUBLIC_SKIP.has(k) && v && typeof v === 'object');
  }
  function materialNodeForPath(parts){
    let node = DATA.materials;
    for(const part of parts){ if(!node || typeof node !== 'object' || !(part in node)) return null; node = node[part]; }
    return node;
  }
  function normAr(value){ return normalizeText(value).toLowerCase().replace(/[إأآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^\w\s\u0600-\u06FF]/g,' ').replace(/\s+/g,' ').trim(); }
  function tokens(value){ const stop = new Set(['في','من','الى','إلى','على','عن','و','او','أو','مع','حسب','قواعد','احكام','أحكام']); return new Set(normAr(value).split(' ').filter(t=>t.length>1 && !stop.has(t))); }
  function similarity(a,b){ const ta=tokens(a), tb=tokens(b); if(!ta.size || !tb.size) return 0; let common=0; for(const t of ta) if(tb.has(t)) common++; return common/Math.max(1, Math.min(ta.size,tb.size)); }
  function bestMaterialMatch(parts){
    const exact = materialNodeForPath(parts); if(exact && typeof exact === 'object') return [parts, exact];
    if(!parts.length) return [[], null];
    const title = parts[parts.length-1]; const rootFilter = DATA.materials[parts[0]] ? parts[0] : null;
    const searchRoot = rootFilter ? DATA.materials[rootFilter] : DATA.materials; const prefix = rootFilter ? [rootFilter] : [];
    let bestPath=[], bestNode=null, bestScore=0;
    function walk(node,path){
      if(!node || typeof node !== 'object') return;
      if(path.length){ const score = similarity(title, path[path.length-1]); if(score > bestScore){ bestScore=score; bestPath=path.slice(); bestNode=node; } }
      for(const [key, child] of childItems(node)) walk(child, path.concat([String(key)]));
    }
    walk(searchRoot, prefix);
    if(bestNode && bestScore >= 0.5) return [bestPath, bestNode];
    return [parts, null];
  }
  function materialGroupsUnderNode(node, basePath){
    const results=[];
    function walk(n,path){
      if(!n || typeof n !== 'object') return;
      if(n['مادة']) results.push({title:path[path.length-1] || '', group_code:path.join(' > '), summary:(Array.isArray(n['ملخص'])?n['ملخص'].join('\n'):String(n['ملخص'] || '')).slice(0,180)});
      else for(const [key, child] of childItems(n)) walk(child, path.concat([String(key)]));
    }
    walk(node, basePath); return results;
  }
  function expectedSecondsForMaterial(text){ const words = String(text || '').match(/\w+/g); const n = words ? words.length : 0; return n ? Math.max(20, Math.round(n/130*60)) : 0; }
  function imageItemFromValue(value, caption=''){
    if(value == null) return null;
    let src='', cap=caption;
    if(typeof value === 'object' && !Array.isArray(value)){
      src = value.src || value.url || value.image || value.image_url || value.path || value.file || value.filename || value.name || value['صورة'] || value['תמונה'] || value.image_path || value['קובץ תמונה'] || '';
      cap = cap || value.caption || value.description || value.title || value['شرح'] || '';
    }else if(typeof value === 'string') src = value;
    const urls = imageUrlsForValue(src);
    return urls.length ? {src:urls[0], urls, caption:String(cap || '')} : null;
  }
  function materialImagesFromNode(node){
    if(!node || typeof node !== 'object') return [];
    const rawValues=[]; ['صور','images','image','صورة','תמונה','image_path','קובץ תמונה'].forEach(k=>{ if(k in node) rawValues.push(node[k]); });
    const items=[];
    for(const raw of rawValues){
      if(Array.isArray(raw)) raw.forEach(item=>{ const p=imageItemFromValue(item); if(p) items.push(p); });
      else if(raw && typeof raw === 'object'){
        const p=imageItemFromValue(raw); if(p) items.push(p);
        else Object.entries(raw).forEach(([k,v])=>{ const p2=imageItemFromValue(k, (v && typeof v === 'object') ? '' : String(v || '')); if(p2) items.push(p2); });
      }else{ const p=imageItemFromValue(raw); if(p) items.push(p); }
    }
    const seen=new Set(), out=[]; for(const item of items){ const key=(item.urls && item.urls[0]) || item.src || ''; if(key && !seen.has(key)){ seen.add(key); out.push(item); } }
    return out;
  }
  function questionImagesForMaterialPath(parts, limit=120){
    const code = parts.map(p=>String(p).trim()).filter(Boolean).join(' > '); if(!code) return [];
    const qids=[], seenQ=new Set();
    for(const leaf of DATA.leafInfos){ const leafCode=String(leaf.group_code || ''); if(leafCode === code || leafCode.startsWith(code + ' > ')){ for(const qid of leaf.question_ids || []){ const s=String(qid); if(!seenQ.has(s)){ seenQ.add(s); qids.push(s); } } } }
    const items=[], seenImg=new Set();
    for(const qid of qids){
      const q = DATA.byId[qid] || DATA.byNumber[qid]; if(!q) continue;
      const urls = questionImageUrls(q); if(!urls.length) continue;
      const key=urls[0]; if(seenImg.has(key)) continue; seenImg.add(key);
      const number = q.number || qid; const desc = q.image_description || q['מה רואים בתמונה'] || q.what_seen || '';
      items.push({src:urls[0], urls, caption:`سؤال ${number}` + (desc ? ` — ${desc}` : ''), question_number:number});
      if(items.length >= limit) break;
    }
    return items;
  }
  function mergeImageItems(a,b){ const seen=new Set(), out=[]; for(const group of [a||[], b||[]]) for(const item of group){ const key=(item.urls&&item.urls[0]) || item.src || item.url || ''; if(key && !seen.has(key)){ seen.add(key); out.push(item); } } return out; }

  async function handleApi(endpoint, urlObj, init){
    await loadData();
    const method = ((init && init.method) || 'GET').toUpperCase();
    const body = parseBody(init || {});
    if(endpoint === '/api/ping') return {ok:true, questions:DATA.questions.length, leaves:DATA.leafInfos.length};
    if(endpoint === '/api/register' && method === 'POST'){
      const username = safeUsername(body.username); if(!String(body.full_name || '').trim()) throw {status:400, detail:'أدخل الاسم الكامل.'};
      if(!username) throw {status:400, detail:'أدخل اسم المستخدم.'};
      if(String(body.password || '').length < 4) throw {status:400, detail:'كلمة المرور يجب أن تكون 4 أحرف على الأقل.'};
      const license = VALID_LICENSE_CODES.has(body.license_degree) ? body.license_degree : null; if(!license) throw {status:400, detail:'اختر درجة رخصة قيادة صحيحة.'};
      const store = loadStore(); if(store.users[username]) throw {status:400, detail:'اسم المستخدم موجود. اختر اسماً آخر.'};
      const token = makeToken();
      store.users[username] = {id:Object.keys(store.users).length+1, username, full_name:String(body.full_name).trim(), password:String(body.password), license_degree:license, gender:['male','female'].includes(body.gender)?body.gender:'male', created_at:nowIso(), last_login_at:nowIso(), states:{}, history:[], study_log:[]};
      store.tokens[token] = username; saveStore(store); return {token, message:'تم التسجيل بنجاح.'};
    }
    if(endpoint === '/api/login' && method === 'POST'){
      const username = safeUsername(body.username); const store = loadStore(); const user = store.users[username];
      if(!user) throw {status:401, detail:'اسم المستخدم غير موجود. سجّل طالباً جديداً أولاً.'};
      if(String(body.password || '') !== String(user.password || '')) throw {status:401, detail:'كلمة المرور غير صحيحة.'};
      const token = makeToken(); user.last_login_at = nowIso(); store.tokens[token] = username; saveStore(store); return {token, message:'تم تسجيل الدخول.'};
    }
    if(endpoint === '/api/guest-login' && method === 'POST'){
      const store = loadStore(); const token = makeToken(); const username = `guest_${Date.now()}_${Math.random().toString(16).slice(2,8)}`;
      store.users[username] = {id:Object.keys(store.users).length+1, username, full_name:'عرض المادة العامة', password:'', license_degree:VALID_LICENSE_CODES.has(body.license_degree)?body.license_degree:'B', gender:['male','female'].includes(body.gender)?body.gender:'male', created_at:nowIso(), last_login_at:nowIso(), states:{}, history:[], study_log:[]};
      store.tokens[token] = username; saveStore(store); return {token, message:'تم الدخول إلى المادة العامة.'};
    }
    if(endpoint === '/api/logout' && method === 'POST'){
      const store = loadStore(); const token = authToken(init); if(token) delete store.tokens[token]; saveStore(store); return {ok:true};
    }
    // Public configuration is intentionally available without login.
    // Guest/student flows still send a token, but this keeps the static version resilient on first load.
    if(endpoint === '/api/public-config') return {app_name:APP_NAME, licenses:LICENSE_TYPES.map(([c,n])=>({code:c,label:`${c} — ${n}`})), license_degree:'عام', total_questions:DATA.questions.length, tree:publicMaterialTree()};
    const ctx = requireUser(init || {}); const user = ctx.user;
    if(endpoint === '/api/me') return {id:user.id, username:user.username, full_name:user.full_name, license_degree:user.license_degree, gender:user.gender, created_at:user.created_at || ''};
    if(endpoint === '/api/profile' && method === 'POST'){
      if(body.full_name != null){ if(!String(body.full_name).trim()) throw {status:400, detail:'أدخل الاسم الكامل.'}; user.full_name = String(body.full_name).trim(); }
      if(body.license_degree != null){ if(!VALID_LICENSE_CODES.has(body.license_degree)) throw {status:400, detail:'اختر درجة رخصة صحيحة.'}; user.license_degree = body.license_degree; }
      if(body.gender != null) user.gender = ['male','female'].includes(body.gender) ? body.gender : 'male';
      if(body.password){ if(String(body.password).length < 4) throw {status:400, detail:'كلمة المرور يجب أن تكون 4 أحرف على الأقل.'}; user.password = String(body.password); }
      saveStore(ctx.store); return {ok:true};
    }
    if(endpoint === '/api/config') return {app_name:APP_NAME, licenses:LICENSE_TYPES.map(([c,n])=>({code:c,label:`${c} — ${n}`})), license_degree:user.license_degree, total_questions:DATA.questions.length, tree:treeWithCounts(user.license_degree, user)};
    if(endpoint === '/api/dashboard'){ requireRegistered(user); return dashboard(user); }
    if(endpoint === '/api/sync/legacy' && method === 'POST') return {ok:true, mode:'static', detail:'في نسخة GitHub Pages تُحفظ بيانات الطالب داخل المتصفح فقط.'};
    if(endpoint === '/api/exam/start' && method === 'POST'){
      requireRegistered(user); let mode = ['exam','errors','favorites','all'].includes(body.mode) ? body.mode : 'exam'; if(mode === 'all') mode='exam';
      const pool = buildExamPool(user, body.selected_group_codes || [], mode, body.target_size, !!body.allow_fill);
      if(!pool.length) return {session_id:null, questions:[], message:'لا توجد أسئلة مناسبة حسب الاختيار الحالي.'};
      const sessionId = Date.now();
      return {session_id:sessionId, mode, count:pool.length, questions:pool.map(q=>publicQuestion(q, mode==='errors' || mode==='favorites', getState(user, q.id)))};
    }
    if(endpoint.startsWith('/api/question/')){
      const id = decodeURIComponent(endpoint.split('/').pop()); const q = DATA.byId[id] || DATA.byNumber[id]; if(!q) throw {status:404, detail:'السؤال غير موجود.'}; return publicQuestion(q, true, getState(user, q.id));
    }
    if(endpoint === '/api/answer' && method === 'POST'){
      requireRegistered(user);
      const q = DATA.byId[String(body.question_id)] || DATA.byNumber[String(body.question_id)]; if(!q) throw {status:404, detail:'السؤال غير موجود.'};
      const selected = (q.choices || []).find(c=>c.key === body.selected_key); if(!selected) throw {status:400, detail:'اختر إجابة صحيحة من الخيارات.'};
      const correctKey = q.correct_key || ''; const correctAnswer = q.correct_answer || (((q.choices || []).find(c=>c.key===correctKey) || {}).text || '');
      const isCorrect = selected.key === correctKey || normalizeText(selected.text) === normalizeText(correctAnswer);
      const qid = String(q.id); const treePath = q.group_code || ((DATA.questionGroups[qid] && Array.from(DATA.questionGroups[qid])[0]) || '');
      const rec = ensureState(user, qid); const prevStatus = rec.status || ''; const everWrong = !!rec.ever_wrong; const at = nowIso();
      let statusAfter;
      if(isCorrect){
        const canMaster = prevStatus === STATUS_ONCE_CORRECT && !everWrong && hoursSince(rec.last_correct_at || rec.last_answered_at) >= 24;
        statusAfter = canMaster ? STATUS_MASTERED : STATUS_ONCE_CORRECT;
        rec.status = statusAfter; rec.last_answered_at = at; rec.last_correct_at = at; if(!rec.tree_path) rec.tree_path = treePath;
      }else{
        statusAfter = STATUS_WRONG; rec.status = statusAfter; rec.ever_wrong = 1; rec.last_answered_at = at; if(!rec.tree_path) rec.tree_path = treePath;
      }
      user.history = user.history || [];
      user.history.push({question_id:qid, selected_key:selected.key, selected_answer:selected.text, correct_key:correctKey, correct_answer:correctAnswer, is_correct:!!isCorrect, status_after:statusAfter, tree_path:treePath, answered_at:at});
      saveStore(ctx.store);
      return {is_correct:!!isCorrect, selected_key:selected.key, correct_key:correctKey, correct_answer:correctAnswer, status_after:statusAfter, state:clone(rec), explanation:q.explanation || ''};
    }
    if(endpoint === '/api/favorite' && method === 'POST'){
      requireRegistered(user); const q = DATA.byId[String(body.question_id)] || DATA.byNumber[String(body.question_id)]; if(!q) throw {status:404, detail:'السؤال غير موجود.'};
      const rec = ensureState(user, q.id); rec.favorite = rec.favorite ? 0 : 1; if(!rec.tree_path) rec.tree_path = q.group_code || ''; saveStore(ctx.store); return {favorite:!!rec.favorite};
    }
    if(endpoint === '/api/material'){
      const group = urlObj.searchParams.get('group_code') || '';
      const parts = group.split('>').map(p=>p.trim()).filter(Boolean);
      const [matchedPath, node] = bestMaterialMatch(parts);
      const title = matchedPath.length ? matchedPath[matchedPath.length-1] : (parts[parts.length-1] || '');
      if(!node || typeof node !== 'object') return {type:'empty', group_code:group, title, material:'', summary:'', tips:'', expected_seconds:0};
      if(!node['مادة']){
        return {type:'group_list', group_code:matchedPath.join(' > '), title, groups:materialGroupsUnderNode(node, matchedPath), material:'', summary:'', tips:'', images:mergeImageItems(materialImagesFromNode(node), questionImagesForMaterialPath(matchedPath)), expected_seconds:0};
      }
      let material = node['مادة'] || '', summary = node['ملخص'] || '', tips = node['نصائح'] || '';
      if(Array.isArray(summary)) summary = summary.map(s=>'• ' + s).join('\n');
      if(Array.isArray(tips)) tips = tips.map(s=>'• ' + s).join('\n');
      return {type:'material', group_code:matchedPath.join(' > '), title, material:String(material || ''), summary:String(summary || ''), tips:String(tips || ''), images:mergeImageItems(materialImagesFromNode(node), questionImagesForMaterialPath(matchedPath)), expected_seconds:expectedSecondsForMaterial(String(material || ''))};
    }
    if(endpoint === '/api/study' && method === 'POST'){
      user.study_log = user.study_log || []; user.study_log.push(Object.assign({logged_at:nowIso()}, body)); saveStore(ctx.store); return {ok:true};
    }
    if(endpoint === '/api/history'){
      requireRegistered(user); const limit = Math.max(1, Math.min(5000, Number(urlObj.searchParams.get('limit') || 500)));
      return (user.history || []).slice(-limit).reverse().map(h=>{ const q=DATA.byId[String(h.question_id)] || {}; return {at:h.answered_at, question_id:String(h.question_id), number:q.number || h.question_id, question:q.question || '', selected_key:h.selected_key, selected_answer:h.selected_answer, correct_key:h.correct_key, correct_answer:h.correct_answer, is_correct:!!h.is_correct, status_after:h.status_after, tree_path:h.tree_path}; });
    }
    throw {status:404, detail:'Endpoint غير مدعوم في النسخة الثابتة: ' + endpoint};
  }

  function csvEscape(v){ const s=String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s; }
  async function handleExport(endpoint, init){
    await loadData(); const ctx = requireUser(init || {}); const user = ctx.user; requireRegistered(user);
    const rows = (user.history || []).map(h=>{ const q=DATA.byId[String(h.question_id)] || {}; return [h.answered_at, q.number || h.question_id, q.question || '', h.selected_key, h.selected_answer, h.correct_key, h.correct_answer, h.is_correct ? '1':'0', h.status_after, h.tree_path]; });
    if(endpoint.endsWith('/history.csv')){
      const header = ['answered_at','number','question','selected_key','selected_answer','correct_key','correct_answer','is_correct','status_after','tree_path'];
      return textResponse([header, ...rows].map(r=>r.map(csvEscape).join(',')).join('\n'), 'text/csv; charset=utf-8');
    }
    const d = dashboard(user);
    return textResponse(`ملخص الطالب\nالاسم: ${user.full_name}\nالرخصة: ${user.license_degree}\n${d.progress_text}\n${d.cumulative.success_line}\n${d.today.success_line}\n`, 'text/plain; charset=utf-8');
  }

  window.fetch = async function(input, init={}){
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    let urlObj;
    try{ urlObj = new URL(rawUrl, location.href); }catch{ return originalFetch(input, init); }
    const path = urlObj.pathname;
    const idx = path.indexOf('/api/');
    if(idx !== -1){
      const endpoint = path.slice(idx);
      try{
        if(endpoint === '/api/export/history.csv' || endpoint === '/api/report/summary.txt') return await handleExport(endpoint, init || {});
        const result = await handleApi(endpoint, urlObj, init || {});
        return jsonResponse(result);
      }catch(err){ return errorResponse(err); }
    }
    return originalFetch(input, init);
  };
})();


const state = {
  // v42: text-only comprehensive help guide, no help images, material title, exam-only view, standardized answer explanation format.
  token: '',
  accessMode: 'student', // student | public
  me: null,
  config: null,
  dashboard: null,
  selectedGroups: new Set(),
  sessionId: null,
  questions: [],
  currentIndex: 0,
  answered: new Map(),
  currentCorrect: 0,
  currentWrong: 0,
  deferredInstall: null,
  currentMaterialStart: null,
  currentMaterialGroup: '',
  currentMaterialExpected: 0,
  maxScrollPct: 0,
  treeQuery: '',
  examMode: 'exam',
  historyItems: [],
  viewMode: 'exam',
  examTimerSeconds: 45 * 60,
  examTimerHandle: null,
  examTimedOut: false,
  materialView: false,
  materialHistory: [],
  helpView: false,
};

function toast(msg, ms=3300){
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(()=>el.classList.add('hidden'), ms);
}

async function api(path, opts={}){
  const headers = Object.assign({'Content-Type':'application/json'}, opts.headers || {});
  if(state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, Object.assign({}, opts, {headers}));
  if(res.status === 401){
    localStorage.removeItem('theory_token');
    state.token = '';
    showAuth();
    throw new Error('تسجيل الدخول مطلوب');
  }
  if(!res.ok){
    let detail = '';
    try { detail = (await res.json()).detail || res.statusText; } catch { detail = res.statusText; }
    throw new Error(detail);
  }
  return res.json();
}

function showAuth(){
  $('#authScreen').classList.remove('hidden');
  $('#appScreen').classList.add('hidden');
}
function showApp(){
  $('#authScreen').classList.add('hidden');
  $('#appScreen').classList.remove('hidden');
  applyAccessMode();
}

function switchToLoginTab(){
  const panel = $('#authRegisterPanel');
  if(panel) panel.classList.add('hidden');
}

function showAuthPanelTab(tab='login'){
  const loginForm = $('#loginForm');
  const registerForm = $('#registerForm');
  const loginBtn = $('#loginTabBtn');
  const newBtn = $('#newStudentTabBtn');
  const showRegister = tab === 'register';
  if(loginForm) loginForm.classList.toggle('hidden', showRegister);
  if(registerForm) registerForm.classList.toggle('hidden', !showRegister);
  if(loginBtn) loginBtn.classList.toggle('active', !showRegister);
  if(newBtn) newBtn.classList.toggle('active', showRegister);
}

function openRegisterPanel(){
  const panel = $('#authRegisterPanel');
  showAuthPanelTab('login');
  if(panel) panel.classList.remove('hidden');
}

function clearAuthInputs(){
  ['loginUsername','loginPassword','regFullName','regUsername','regPassword'].forEach(id=>{
    const el = $('#'+id);
    if(el) el.value = '';
  });
}

function clearRuntimeState(){
  stopExamTimer();
  state.token = '';
  state.accessMode = 'student';
  state.me = null;
  state.config = null;
  state.dashboard = null;
  state.selectedGroups.clear();
  state.sessionId = null;
  state.questions = [];
  state.currentIndex = 0;
  state.answered.clear();
  state.currentCorrect = 0;
  state.currentWrong = 0;
  state.examMode = 'exam';
  state.viewMode = 'exam';
  state.materialView = false;
  state.materialHistory = [];
  state.examTimedOut = false;
}

function finishLocalLogout(){
  localStorage.removeItem('theory_token');
  sessionStorage.removeItem('theory_token');
  closeProfileModal();
  clearRuntimeState();
  clearAuthInputs();
  switchToLoginTab();
  showAuth();
}

async function logoutAndShowAuth(){
  const oldToken = state.token || localStorage.getItem('theory_token') || '';
  try{
    await fetch('/api/logout', {
      method:'POST',
      headers: oldToken ? {'Authorization': `Bearer ${oldToken}`} : {}
    });
  }catch{}
  finishLocalLogout();
}

function fillLicenseSelects(){
  const licenses = [
    {code:'B', label:'B — خصوصي'}, {code:'A', label:'A — دراجة نارية'},
    {code:'1', label:'1 — تراكتور'}, {code:'C1', label:'C1 — شحن خفيف'},
    {code:'C', label:'C — شاحنة ثقيلة'}, {code:'D', label:'D — عمومي'}
  ];
  for(const sel of [$('#regLicense'), $('#profileLicense')]){
    if(!sel) continue;
    sel.innerHTML = licenses.map(l=>`<option value="${l.code}">${l.label}</option>`).join('');
  }
}

function setPanel(index){
  const ws = $('#workspace');
  const panel = $$('.panel', ws)[index];
  if(panel){ panel.scrollIntoView({behavior:'smooth', inline:'start', block:'nearest'}); }
  $$('.panel-nav button').forEach(b=>b.classList.toggle('active', Number(b.dataset.panel)===index));
}

function updateActivePanelByScroll(){
  const ws = $('#workspace');
  const panels = $$('.panel', ws);
  if(!panels.length) return;
  const idx = Math.round(ws.scrollLeft / Math.max(1, ws.clientWidth));
  $$('.panel-nav button').forEach(b=>b.classList.toggle('active', Number(b.dataset.panel)===idx));
}

function isPublicMode(){
  return state.accessMode === 'public';
}

function applyAccessMode(){
  const isPublic = isPublicMode();
  const app = $('#appScreen');
  if(app) app.classList.toggle('public-material-mode', isPublic);
  document.body.classList.toggle('public-material-mode', isPublic);
}

function showPublicMaterialStart(){
  setExamRunning(false);
  resetExamView();
  setMaterialView(false);
  hideHelpGuide();
  const welcome = $('#welcomeBox');
  if(welcome){
    welcome.classList.remove('student-welcome');
    welcome.innerHTML = '<h3>المادة العامة</h3><p>اختر موضوعاً من الشجرة لعرض المادة والشرح فقط. لا توجد امتحانات أو إنجازات في هذا الدخول.</p>';
    welcome.classList.remove('hidden');
  }
  $('#questionCard').classList.add('hidden');
  $('#examResultBox').classList.add('hidden');
  hideMaterialBox(true);
  const title = $('#questionPanelTitle');
  if(title) title.textContent = 'المادة العامة';
  const status = $('#questionStatus');
  if(status) status.textContent = '';
}

function isHelpVisible(){
  const box = $('#helpGuideBox');
  return !!box && !box.classList.contains('hidden');
}

function hideHelpGuide(){
  const box = $('#helpGuideBox');
  if(box) box.classList.add('hidden');
  const qp = document.querySelector('.question-panel');
  if(qp) qp.classList.remove('showing-help');
  state.helpView = false;
}

function buildHelpGuideHtml(){
  const modeNote = isPublicMode()
    ? '<div class="help-tip help-tip-public"><strong>أنت الآن في دخول عام:</strong> تستطيع قراءة المادة، فتح الصور، والتنقل بين المواضيع. لا تُحفظ نتيجة ولا تُفتح الامتحانات والإنجازات إلا بعد تسجيل طالب.</div>'
    : '<div class="help-tip help-tip-student"><strong>أنت داخل حساب طالب:</strong> كل حلّ، كل خطأ، كل مراجعة، وكل مادة تقرؤها يمكن أن تؤثر على التقدم العام، الأخطاء، والنجاح التراكمي.</div>';
  return `
    <div class="help-guide-hero">
      <span class="help-kicker">دليل الاستخدام الكامل</span>
      <h3>كيف تستخدم البرنامج من البداية حتى التقدم للامتحان؟</h3>
      <p>هذا الدليل مكتوب للطالب خطوة بخطوة. اقرأه مرة واحدة بهدوء، وستعرف معنى كل زر، كل مؤشر، وكل قسم في البرنامج.</p>
      ${modeNote}
      <div class="help-toc" aria-label="أقسام الدليل">
        <span>الدخول والتسجيل</span><span>اختيار الرخصة</span><span>المواضيع والمادة</span><span>بناء الامتحان</span><span>شرح السؤال</span><span>الإنجازات</span><span>المؤشرات</span><span>طريقة الدراسة</span>
      </div>
    </div>

    <section class="help-section">
      <h4>1. فكرة البرنامج باختصار</h4>
      <p>البرنامج ليس مجرد قائمة أسئلة. الفكرة الأساسية هي أن يتعلم الطالب المادة، يحل الأسئلة، يعرف أين أخطأ، ثم يرجع للمادة الضعيفة حتى يتحسن بشكل تراكمي.</p>
      <div class="help-grid">
        <div class="help-card"><strong>المادة</strong><span>تقرأ القاعدة والشرح والصور المرتبطة بها قبل الامتحان أو بعد الخطأ.</span></div>
        <div class="help-card"><strong>الامتحان</strong><span>يتدرّب الطالب على أسئلة من المواضيع التي يختارها أو من أخطائه ومحفوظاته.</span></div>
        <div class="help-card"><strong>الإنجازات</strong><span>تعرض الصورة العامة: التقدم، الأخطاء، النجاح التراكمي، والمواد التي تحتاج متابعة.</span></div>
      </div>
      <p>أفضل استعمال للبرنامج هو: <strong>اقرأ المادة ← حل امتحاناً ← راجع الخطأ ← أعد الحل لاحقاً</strong>. بهذه الطريقة لا تحفظ الجواب فقط، بل تفهم القاعدة.</p>
    </section>

    <section class="help-section">
      <h4>2. شاشة البداية: ما الفرق بين دخول وتسجيل؟</h4>
      <ul>
        <li><strong>دخول:</strong> يفتح البرنامج في وضع المادة العامة. هذا مناسب لمن يريد قراءة الشرح فقط بدون حساب.</li>
        <li>في وضع <strong>دخول</strong> لا توجد امتحانات ولا إنجازات ولا حفظ تقدم، لأن البرنامج لا يعرف الطالب ولا يستطيع ربط النتائج به.</li>
        <li><strong>تسجيل:</strong> يفتح نافذة فيها خياران: تسجيل دخول لطالب موجود، أو إنشاء طالب جديد.</li>
        <li>إذا كان الطالب يريد متابعة حقيقية، حفظ أخطائه، معرفة نجاحه التراكمي، ورؤية توصيات شخصية؛ يجب الدخول بحساب طالب.</li>
      </ul>
      <div class="help-tip"><strong>الخلاصة:</strong> دخول = قراءة عامة. تسجيل = متابعة طالب كاملة.</div>
    </section>

    <section class="help-section">
      <h4>3. تسجيل طالب جديد</h4>
      <ol>
        <li>اضغط <strong>تسجيل</strong> من شاشة البداية.</li>
        <li>اختر <strong>طالب جديد</strong>.</li>
        <li>اكتب الاسم الكامل كما تريد أن يخاطبك البرنامج.</li>
        <li>اختر اسم مستخدم وكلمة مرور يسهل عليك تذكرهما.</li>
        <li>اختر <strong>نوع الرخصة</strong> بدقة، لأن الشجرة والأسئلة تتأثر بها.</li>
        <li>اختر الجنس: ذكر أو أنثى. هذا لا يؤثر على الأسئلة، لكنه يجعل الرسائل الشخصية مناسبة في الصياغة.</li>
      </ol>
      <p>بعد التسجيل، يدخل الطالب لحسابه وتبدأ المتابعة الشخصية. كل نتيجة لاحقة تُحسب ضمن تقدمه.</p>
    </section>

    <section class="help-section">
      <h4>4. تسجيل الدخول لطالب موجود</h4>
      <ul>
        <li>اضغط <strong>تسجيل</strong>، ثم ابقَ في تبويب <strong>تسجيل دخول</strong>.</li>
        <li>اكتب اسم المستخدم وكلمة المرور.</li>
        <li>بعد الدخول تظهر بيانات الطالب في الأعلى، ومعها نوع الرخصة والمؤشرات.</li>
        <li>إذا دخل طالب آخر على نفس الجهاز، يجب تغيير المستخدم من بيانات الحساب حتى لا تختلط النتائج.</li>
      </ul>
      <div class="help-warning"><strong>تنبيه:</strong> لا تحل الأسئلة من حساب طالب آخر، لأن كل خطأ أو نجاح سيُسجّل على حسابه.</div>
    </section>

    <section class="help-section">
      <h4>5. اختيار الرخصة ولماذا هو مهم</h4>
      <p>نوع الرخصة ليس معلومة شكلية. الرخصة تحدد أي أسئلة ومواد تظهر للطالب. لذلك تغيير الرخصة قد يغيّر محتوى البرنامج المعروض.</p>
      <ul>
        <li>رخصة <strong>B</strong> تعرض مواد وأسئلة السيارة الخصوصية.</li>
        <li>رخص الشاحنات أو الباصات أو الدراجة أو التراكتور قد تضيف أو تحذف مواضيع بحسب ما يلزم لهذه الرخصة.</li>
        <li>إذا غيّرت الرخصة، قد يتغير عدد الأسئلة الكلي، ولذلك قد يتغير أيضاً <strong>التقدم العام</strong>.</li>
        <li>قد تظهر مواد جديدة لم تكن ظاهرة سابقاً، وقد تختفي مواد لا تخص الرخصة الجديدة.</li>
      </ul>
      <div class="help-tip"><strong>نصيحة:</strong> إذا كنت تستعد لرخصة معينة، لا تترك الرخصة على نوع آخر، لأن التدريب سيكون غير دقيق.</div>
    </section>

    <section class="help-section">
      <h4>6. الشريط العلوي: ماذا يوجد فيه؟</h4>
      <p>الشريط العلوي يعطيك صورة سريعة عن حالة الطالب بدون فتح أي شاشة إضافية.</p>
      <div class="help-grid two">
        <div class="help-card"><strong>اسم الطالب والرخصة</strong><span>يعرض من هو الطالب الحالي ونوع الرخصة التي يتدرب عليها.</span></div>
        <div class="help-card"><strong>زر المساعدة [?]</strong><span>يفتح هذا الدليل في العمود الأوسط. يظهر أيضاً في الدخول العام.</span></div>
        <div class="help-card"><strong>التقدم العام</strong><span>يبين كم سؤالاً تم التعامل معه من مجموع الأسئلة الظاهرة لهذه الرخصة.</span></div>
        <div class="help-card"><strong>النجاح التراكمي</strong><span>يعرض نسبة النجاح المتراكمة وعدد الأخطاء. هذا مؤشر مهم لجاهزية الطالب.</span></div>
      </div>
    </section>

    <section class="help-section">
      <h4>7. معنى المؤشر والألوان</h4>
      <p>المؤشر ليس مجرد لون جميل؛ هو ملخص بصري لحالة الطالب.</p>
      <ul>
        <li><strong>الجزء الأخضر:</strong> يدل على الأسئلة أو المواد التي أصبحت أقوى عند الطالب.</li>
        <li><strong>الجزء الأخضر الفاتح:</strong> يدل على تقدم جيد لكنه قد يحتاج تثبيتاً ومراجعة لاحقة.</li>
        <li><strong>الجزء الأحمر:</strong> يدل على أخطاء أو نقاط ضعف يجب الرجوع إليها.</li>
        <li>كلما قل الأحمر وزاد الأخضر، كان الطالب أقرب إلى الجاهزية.</li>
      </ul>
      <p>لكن لا تعتمد على اللون وحده. اقرأ أيضاً <strong>النجاح التراكمي</strong> وعدد الأخطاء؛ لأن النجاح الحقيقي هو الثبات مع الوقت، وليس نتيجة امتحان واحد فقط.</p>
    </section>

    <section class="help-section">
      <h4>8. النجاح التراكمي وعدد الأخطاء</h4>
      <p><strong>النجاح التراكمي</strong> هو قياس لجودة أداء الطالب عبر التدريبات، وليس مجرد نتيجة لحظة واحدة. لذلك قد ينجح الطالب في امتحان واحد، لكن يبقى نجاحه التراكمي بحاجة إلى رفع إذا كانت له أخطاء سابقة كثيرة.</p>
      <ul>
        <li>النسبة المرتفعة مع أخطاء قليلة تعني أن الطالب يسير بشكل جيد.</li>
        <li>النسبة المتوسطة تعني أن الطالب يحتاج مراجعة مركزة، خصوصاً للمواد التي ظهر فيها ضعف.</li>
        <li>عدد الأخطاء مهم جداً؛ لأن كل خطأ هو إشارة إلى قاعدة لم تثبت بعد.</li>
        <li>عند الاقتراب من إنهاء الأسئلة مع نجاح تراكمي مرتفع، يبدأ البرنامج باقتراح التقدم للامتحان الرسمي.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>9. الأعمدة الثلاثة في البرنامج</h4>
      <p>البرنامج مبني على ثلاثة أعمدة رئيسية، ويمكن التنقل بينها من الأزرار العلوية.</p>
      <div class="help-grid">
        <div class="help-card"><strong>المواضيع</strong><span>الشجرة التي تختار منها المواد والمواضيع. منها تبدأ القراءة أو اختيار مواد للامتحان.</span></div>
        <div class="help-card"><strong>السؤال / المادة</strong><span>العمود الأوسط. يعرض الترحيب، المساعدة، المادة، السؤال، أو شرح السؤال حسب ما تختار.</span></div>
        <div class="help-card"><strong>الإنجازات</strong><span>تعرض ملخص الأداء: التقدم، الأخطاء، المواد الضعيفة، والمحطات المهمة في دراسة الطالب.</span></div>
      </div>
      <p>عند اختيار أي مادة أو امتحان أو إنجاز، يختفي دليل المساعدة تلقائياً حتى لا يزاحم العمل الأساسي.</p>
    </section>

    <section class="help-section">
      <h4>10. شاشة الترحيب بعد دخول الطالب</h4>
      <p>بعد دخول الطالب، لا يعرض البرنامج شاشة فارغة؛ بل يبدأ برسالة شخصية في العمود الأوسط.</p>
      <ul>
        <li>الرسالة تخاطب الطالب باسمه.</li>
        <li>الصياغة تراعي إذا كان الطالب ذكراً أو أنثى.</li>
        <li>البرنامج قد يذكر مادة يظهر فيها ضعف أو لم تُدرس بعد.</li>
        <li>إذا ضغط الطالب على المادة المقترحة، ينتقل مباشرة إلى شرحها.</li>
        <li>الرسالة تتغير بحسب حالة الطالب: بداية جديدة، أخطاء كثيرة، تحسن ملحوظ، مداومة، أو جاهزية عالية.</li>
      </ul>
      <div class="help-tip"><strong>المهم:</strong> لا تتجاهل التوصيات. أحياناً قراءة مادة واحدة ضعيفة تغيّر مسار النجاح التراكمي كله.</div>
    </section>

    <section class="help-section">
      <h4>11. كيف أختار مادة من الشجرة؟</h4>
      <ol>
        <li>اذهب إلى عمود <strong>المواضيع</strong>.</li>
        <li>افتح العنوان الرئيسي، ثم العناوين الفرعية تحته.</li>
        <li>عندما تصل إلى اسم مادة نهائي، اضغط عليه لفتح الشرح.</li>
        <li>يمكن استعمال مربع البحث للعثور على كلمة أو عنوان بسرعة.</li>
        <li>إذا كانت المادة ضمن توصية البرنامج في شاشة الترحيب، تستطيع الضغط عليها مباشرة من القائمة.</li>
      </ol>
      <p>المادة ليست منفصلة عن الأسئلة. الأسئلة مبنية على القواعد الموجودة في المادة، لذلك القراءة قبل الحل تقلل الأخطاء.</p>
    </section>

    <section class="help-section">
      <h4>12. عرض المادة والصور</h4>
      <p>عند فتح مادة يظهر عنوانها الأخير في الأعلى، حتى تعرف بالضبط أي موضوع تقرأ.</p>
      <ul>
        <li>النص يشرح القواعد الأساسية بلغة مرتبة.</li>
        <li>إذا وجدت صور داخل المادة فهي جزء من الفهم، خاصة في الإشارات، المفترقات، المسالك، والوقوف.</li>
        <li>زر <strong>إلى الأمام</strong> ينقلك للمادة التالية في ترتيب الشجرة.</li>
        <li>زر <strong>إلى الخلف</strong> يرجعك للمادة السابقة.</li>
        <li>زر <strong>رجوع</strong> يعيدك من عرض المادة إلى الحالة السابقة.</li>
      </ul>
      <div class="help-warning"><strong>قاعدة مهمة:</strong> لا تنتقل بسرعة بين المواد فقط لأجل إنهائها. اقرأ النص والصورة معاً، لأن كثيراً من أسئلة الامتحان تعتمد على فهم الصورة.</div>
    </section>

    <section class="help-section">
      <h4>13. كيف نختار مواد للامتحان؟</h4>
      <ol>
        <li>افتح عمود <strong>المواضيع</strong>.</li>
        <li>ضع علامة على الموضوع أو المادة التي تريد التدريب عليها.</li>
        <li>يمكن اختيار موضوع كبير، فيدخل تحته عدد من المواد.</li>
        <li>يمكن اختيار مادة محددة إذا أردت تدريباً مركزاً.</li>
        <li>بعد الاختيار انتقل إلى قسم السؤال واختر نوع التدريب المناسب.</li>
      </ol>
      <p>اختيار موضوع كبير مناسب للمراجعة العامة. اختيار مادة محددة مناسب عندما تعرف أن ضعفك في نقطة معينة.</p>
    </section>

    <section class="help-section">
      <h4>14. أنواع الامتحانات والتدريب</h4>
      <ul>
        <li><strong>الكل:</strong> تدريب عام من الأسئلة المرتبطة بالمواضيع المختارة.</li>
        <li><strong>أخطاء:</strong> يركز على الأسئلة التي أخطأ فيها الطالب سابقاً. هذا مهم جداً لرفع النجاح التراكمي.</li>
        <li><strong>محفوظات:</strong> يعرض الأسئلة التي وضع عليها الطالب نجمة للرجوع إليها لاحقاً.</li>
        <li><strong>امتحان عادي:</strong> يحاول البرنامج بناء امتحان تدريبي بعدد أسئلة مناسب، غالباً مثل أسلوب الامتحان الحقيقي.</li>
      </ul>
      <div class="help-tip"><strong>أفضل ترتيب:</strong> ابدأ بالكل لفهم المستوى، ثم أخطاء لمعالجة الضعف، ثم محفوظات قبل الامتحان الرسمي.</div>
    </section>

    <section class="help-section">
      <h4>15. ماذا يحدث عند بدء الامتحان؟</h4>
      <p>عند بدء الامتحان يخفي البرنامج الشاشات غير الضرورية ويعرض فقط ما يحتاجه الطالب للحل.</p>
      <ul>
        <li>تظهر صيغة السؤال بوضوح.</li>
        <li>إذا كان للسؤال صورة، تظهر الصورة مع السؤال.</li>
        <li>تظهر الإجابات الممكنة.</li>
        <li>يظهر الوقت أو المؤقت عندما يكون الامتحان مرتبطاً بزمن.</li>
        <li>تظهر أزرار الحل والانتقال والشرح حسب مرحلة السؤال.</li>
      </ul>
      <p>هذا التصميم مقصود حتى لا يتشتت الطالب أثناء الحل.</p>
    </section>

    <section class="help-section">
      <h4>16. معنى الوقت أثناء الامتحان</h4>
      <p>الوقت يعلّم الطالب إدارة الامتحان، لا مجرد الإجابة الصحيحة. في الامتحان الحقيقي لا يكفي أن تعرف الجواب؛ يجب أن تصل إليه بهدوء وفي وقت مناسب.</p>
      <ul>
        <li>لا تتسرع في أول الأسئلة.</li>
        <li>إذا كان السؤال سهلاً، أجب وانتقل.</li>
        <li>إذا كان السؤال يحتاج صورة أو قراءة دقيقة، خذ وقتك لكن لا تتوقف طويلاً.</li>
        <li>التدريب المتكرر يجعل قراءة السؤال أسرع وأدق.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>17. كيف أتعامل مع السؤال؟</h4>
      <ol>
        <li>اقرأ السؤال كاملاً قبل النظر إلى الإجابات.</li>
        <li>إذا توجد صورة، افحصها جيداً: الإشارة، الطريق، اتجاه السير، المركبات، الممرات، والعلامات.</li>
        <li>اقرأ كل الإجابات، ولا تختر أول جواب يبدو صحيحاً قبل مقارنة الباقي.</li>
        <li>اختر إجابة واحدة.</li>
        <li>اضغط <strong>فحص الإجابة</strong>.</li>
        <li>بعد الفحص استعمل <strong>الشرح</strong> لفهم السبب، خاصة إذا أخطأت.</li>
      </ol>
    </section>

    <section class="help-section">
      <h4>18. شرح السؤال: كيف يُعرض؟</h4>
      <p>شرح السؤال مبني حتى يعرف الطالب أمرين: لماذا الجواب الصحيح صحيح، ولماذا باقي الأجوبة خاطئة.</p>
      <div class="help-example">
        <strong>الشكل المطلوب للشرح:</strong>
        <pre>الإجابة الصحيحة هي (X) لأن:
"سبب صحة الإجابة"

وأما باقي الإجابات خاطئة لأن:
(أ) سبب الخطأ.
(ب) سبب الخطأ.
(ج) سبب الخطأ.</pre>
      </div>
      <p>لا يكفي أن تعرف الحرف الصحيح. الأهم أن تفهم لماذا تم استبعاد باقي الأجوبة، لأن الامتحان يغيّر الصياغة ويختبر نفس القاعدة بأشكال مختلفة.</p>
    </section>

    <section class="help-section">
      <h4>19. النجمة والمحفوظات</h4>
      <ul>
        <li>إذا وجدت سؤالاً مهماً أو صعباً، علّمه بالنجمة.</li>
        <li>النجمة لا تعني أن السؤال صحيح أو خاطئ؛ هي فقط علامة شخصية للرجوع إليه.</li>
        <li>من وضع <strong>محفوظات</strong> تستطيع الرجوع للأسئلة المعلّمة بالنجمة.</li>
        <li>استعمل النجمة للأسئلة التي تشعر أنك فهمتها بصعوبة أو تريد مراجعتها قبل الامتحان.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>20. ماذا يحدث بعد الإجابة؟</h4>
      <p>بعد فحص الإجابة، يسجل البرنامج النتيجة على حساب الطالب. هذه النتيجة قد تؤثر على المؤشرات والتوصيات.</p>
      <ul>
        <li>الإجابة الصحيحة ترفع ثقة البرنامج بأن الطالب يعرف القاعدة.</li>
        <li>الإجابة الخاطئة تزيد أهمية مراجعة المادة المرتبطة بالسؤال.</li>
        <li>الأخطاء تظهر في مراجعة الأخطاء، حتى يستطيع الطالب علاجها لاحقاً.</li>
        <li>البرنامج قد يوصي بمادة معينة لأن الأخطاء تكررت فيها أو لأن الطالب لم يتعلمها بعد.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>21. الإنجازات: ماذا أقرأ فيها؟</h4>
      <ul>
        <li>التقدم العام: أين وصلت من مجموع الأسئلة أو المواد المطلوبة.</li>
        <li>النجاح التراكمي: جودة الحل عبر الوقت.</li>
        <li>الأخطاء: عدد ونوع الأسئلة التي تحتاج علاجاً.</li>
        <li>المواد الضعيفة: مواد يجب الرجوع إليها قبل الاستمرار بحل عشوائي.</li>
      </ul>
      <p>قسم الإنجازات ليس للزينة. هو خريطة طريق. إذا قرأته بصدق ستعرف أين يجب أن تدرس، لا أين تحب أن تدرس فقط.</p>
    </section>

    <section class="help-section">
      <h4>22. الدخول العام بدون تسجيل</h4>
      <p>هذا الوضع مفيد لمن يريد الاطلاع على المادة أو شرح قاعدة معينة بسرعة.</p>
      <ul>
        <li>تستطيع فتح شجرة المواضيع.</li>
        <li>تستطيع قراءة المادة والصور.</li>
        <li>لا تستطيع دخول الامتحانات.</li>
        <li>لا توجد إنجازات أو نجاح تراكمي لأن البرنامج لا يعرف الطالب.</li>
        <li>إذا أردت حفظ تقدمك لاحقاً، ادخل من <strong>تسجيل</strong> بحساب طالب.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>23. خطة دراسة مقترحة</h4>
      <ol>
        <li>اختر الرخصة الصحيحة.</li>
        <li>اقرأ أولاً المواد الأساسية: القوانين، الإشارات، الأولوية، السلامة، والمفترقات.</li>
        <li>حل امتحاناً عاماً قصيراً أو كاملاً.</li>
        <li>افتح شرح كل سؤال أخطأت فيه.</li>
        <li>ارجع إلى المادة المرتبطة بالخطأ واقرأها من جديد.</li>
        <li>بعد يوم، راجع أخطاءك مرة أخرى حتى تثبت القاعدة.</li>
        <li>قبل الامتحان الرسمي، راجع المحفوظات والمواد الضعيفة.</li>
      </ol>
      <div class="help-tip"><strong>القاعدة الذهبية:</strong> لا تهرب من الخطأ. الخطأ هو أقصر طريق لمعرفة المادة التي يجب أن تراجعها.</div>
    </section>

    <section class="help-section">
      <h4>24. متى يكون الطالب جاهزاً للامتحان الرسمي؟</h4>
      <p>البرنامج قد يقترح التقدم للامتحان عندما يقترب الطالب من إنهاء الأسئلة أو يصل إلى نسبة حل عالية جداً، ومع ذلك يكون نجاحه التراكمي مرتفعاً.</p>
      <ul>
        <li>إذا وصلت إلى حوالي 99% من الحل أو أنهيت الأسئلة.</li>
        <li>وكان النجاح التراكمي فوق مستوى قوي، مثل 88% وما فوق.</li>
        <li>وكانت الأخطاء المتبقية قليلة ومفهومة.</li>
      </ul>
      <p>عندها يعرض البرنامج اقتراحاً بأن الطالب أصبح متمكناً. هذا الاقتراح يعود للظهور عند كل دخول ما دامت شروط الجاهزية متوفرة.</p>
    </section>

    <section class="help-section">
      <h4>25. مشاكل شائعة وطريقة التعامل معها</h4>
      <ul>
        <li><strong>لا أرى الصور:</strong> تأكد من الاتصال بالإنترنت لأن الصور تُحمّل الآن من رابط الصورة الأصلي في موقع المصدر.</li>
        <li><strong>المادة لا تتغير:</strong> اضغط على عنوان مادة نهائي من الشجرة، وليس فقط على عنوان رئيسي.</li>
        <li><strong>لا أرى الامتحانات:</strong> إذا كنت في دخول عام، يجب التسجيل بحساب طالب.</li>
        <li><strong>المواضيع تغيرت:</strong> غالباً تم تغيير نوع الرخصة، وهذا يؤثر على الشجرة والأسئلة.</li>
        <li><strong>النتائج لا تخصني:</strong> تأكد أنك داخل حسابك أنت، وليس حساب طالب آخر.</li>
      </ul>
    </section>

    <section class="help-section">
      <h4>26. كيف أغلق هذا الشرح؟</h4>
      <p>لا يوجد زر إغلاق خاص ضروري. بمجرد أن تختار أي خيار آخر — مادة، سؤال، امتحان، إنجازات، أو موضوع — يختفي الشرح تلقائياً ويعود العمود الأوسط لما اخترته.</p>
      <div class="help-tip"><strong>تذكّر:</strong> زر المساعدة موجود دائماً للرجوع إلى هذا الدليل عند الحاجة.</div>
    </section>`;
}

function showHelpGuide(){
  if(hasActiveUnfinishedExam() && !confirmLeaveExam('فتح المساعدة')) return;
  if(hasActiveUnfinishedExam()) resetExamView();
  setExamRunning(false);
  setMaterialView(false);
  hideMaterialBox(true);
  updateMaterialTopTitle('');
  const qp = document.querySelector('.question-panel');
  if(qp){
    qp.classList.remove('exam-active');
    qp.classList.add('showing-help');
  }
  const box = $('#helpGuideBox');
  if(box){
    box.innerHTML = buildHelpGuideHtml();
    box.classList.remove('hidden');
  }
  $('#welcomeBox').classList.add('hidden');
  $('#questionCard').classList.add('hidden');
  $('#examResultBox').classList.add('hidden');
  const title = $('#questionPanelTitle');
  if(title) title.textContent = 'مساعدة';
  state.helpView = true;
  setPanel(1);
}

async function loadApp(options={}){
  state.accessMode = options.publicMode ? 'public' : 'student';
  showApp();
  try{
    state.me = await api('/api/me');
    state.config = await api(isPublicMode() ? '/api/public-config' : '/api/config');
    if(isPublicMode()){
      state.dashboard = null;
      $('#userLine').textContent = 'عرض المادة العامة فقط';
      $('#userAvatar').textContent = '📚';
    }else{
      state.dashboard = await api('/api/dashboard');
      $('#userLine').textContent = `${state.me.full_name} | ${state.me.license_degree}`;
      const avatar = state.me.gender === 'female' ? '👩‍🎓' : '👨‍🎓';
      $('#userAvatar').textContent = avatar;
    }
    renderLicenses();
    renderTree();
    applyAccessMode();
    if(isPublicMode()){
      showPublicMaterialStart();
      setTimeout(()=>setPanel(0), 80);
    }else{
      renderDashboard();
      setAuthorizedLinks();
      showWelcomeBox();
      setTimeout(()=>setPanel(1), 80);
    }
  }catch(e){ toast(e.message); }
}

function renderLicenses(){
  const sel = $('#licenseSelect');
  if(!sel) return;
  sel.innerHTML = state.config.licenses.map(l=>`<option value="${l.code}">${l.label}</option>`).join('');
  sel.value = state.me.license_degree;
}

async function changeLicense(){
  const newLicense = $('#licenseSelect').value;
  if(hasActiveUnfinishedExam() && newLicense !== state.me.license_degree && !confirmLeaveExam('تغيير نوع الرخصة')){
    $('#licenseSelect').value = state.me.license_degree;
    return;
  }
  try{
    await api('/api/profile', {method:'POST', body:JSON.stringify({license_degree: newLicense})});
    state.selectedGroups.clear();
    resetExamView();
    await loadApp();
    toast('تم تغيير نوع الرخصة وتحديث الشجرة الديناميكية.');
  }catch(e){ toast(e.message); }
}

function allLeafCodesFromTree(tree){
  const codes = [];
  Object.values(tree || {}).forEach(subs => {
    Object.values(subs || {}).forEach(leaves => {
      (leaves || []).forEach(leaf => {
        if(leaf && leaf.group_code) codes.push(leaf.group_code);
      });
    });
  });
  return Array.from(new Set(codes));
}

function codesAttr(codes){
  return escapeAttr((codes || []).join('||'));
}
function codesFromAttr(value){
  return String(value || '').split('||').filter(Boolean);
}
function selectedCodesCount(codes){
  return codes.filter(c => state.selectedGroups.has(c)).length;
}
function setCodesSelection(codes, checked){
  for(const code of codes || []){
    if(checked) state.selectedGroups.add(code);
    else state.selectedGroups.delete(code);
  }
  renderSelectedCount();
  syncTreeChecks();
}
function syncTreeChecks(){
  $$('.leaf-check').forEach(ch=>{
    const code = ch.dataset.code;
    ch.checked = state.selectedGroups.has(code);
    const row = ch.closest('.leaf-row');
    if(row) row.classList.toggle('selected', ch.checked);
  });
  $$('.node-check').forEach(ch=>{
    const codes = codesFromAttr(ch.dataset.codes);
    const selected = selectedCodesCount(codes);
    ch.checked = !!codes.length && selected === codes.length;
    ch.indeterminate = selected > 0 && selected < codes.length;
    const summary = ch.closest('.tree-summary');
    if(summary) summary.classList.toggle('selected', selected > 0);
  });
}


function treeModeCount(counts){
  const c = counts || {};
  if(state.examMode === 'errors') return Number(c.wrong || 0);
  if(state.examMode === 'favorites') return Number(c.favorite || 0);
  return Number(c.total || 0);
}

function treeModeStatsText(counts){
  const c = counts || {};
  if(state.examMode === 'errors') return `أخطاء: ${c.wrong||0}`;
  if(state.examMode === 'favorites') return `محفوظات: ${c.favorite||0}`;
  return `جديد: ${c.new||0} | خطأ: ${c.wrong||0} | صح: ${c.once_correct||0} | صحيح: ${c.mastered||0} | ⭐ ${c.favorite||0}`;
}

function treeModeEmptyText(){
  if(state.examMode === 'errors') return 'لا توجد مجموعات فيها أخطاء حسب الرخصة الحالية.';
  if(state.examMode === 'favorites') return 'لا توجد مجموعات فيها أسئلة محفوظة حسب الرخصة الحالية.';
  return 'لا توجد مواضيع مطابقة للبحث أو لهذا الترخيص.';
}

function renderTree(){
  const box = $('#treeBox');
  if(!box || !state.config) return;
  const tree = state.config.tree || {};
  const query = normalizeForSearch(state.treeQuery || '');
  const license = state.me?.license_degree || state.config.license_degree || '';
  const licenseLabel = (state.config.licenses || []).find(l=>l.code === license)?.label || license;

  const allModeCodes = [];
  let allModeCount = 0;
  Object.values(tree || {}).forEach(subs => Object.values(subs || {}).forEach(leaves => (leaves || []).forEach(leaf => {
    const n = treeModeCount(leaf.counts);
    if(n > 0){ allModeCodes.push(leaf.group_code); allModeCount += n; }
  })));

  const dynamicTitle = state.examMode === 'errors'
    ? `شجرة الأخطاء — ${licenseLabel}`
    : state.examMode === 'favorites'
      ? `شجرة المحفوظات — ${licenseLabel}`
      : `رخصة: ${licenseLabel}`;

  const dynamicHtml = (!isPublicMode() && allModeCodes.length) ? `<div class="topic-node dynamic-license-node select-all-node">
    <div class="tree-summary">
      <input type="checkbox" class="node-check" data-codes="${codesAttr(allModeCodes)}" aria-label="اختيار أو إلغاء كل المواضيع">
      <span class="summary-title">${escapeHtml(dynamicTitle)}</span>
      <span class="summary-count">${allModeCount}</span>
    </div>
    <div class="dynamic-desc">ضع علامة لاختيار كل المواضيع، أو أزلها لإلغاء اختيار كل المواضيع.</div>
  </div>` : '';

  const topicHtml = Object.entries(tree).map(([topic, subs]) => {
    const topicCodes = [];
    let topicCount = 0;
    const subHtml = Object.entries(subs || {}).map(([sub, leaves]) => {
      const filteredLeaves = (leaves || []).filter(leaf => {
        const n = treeModeCount(leaf.counts);
        if(!isPublicMode() && n <= 0) return false;
        if(!query) return true;
        const hay = normalizeForSearch([topic, sub, leaf.name, leaf.group_code].join(' '));
        return hay.includes(query);
      });
      if(!filteredLeaves.length) return '';
      const subCodes = filteredLeaves.map(leaf=>leaf.group_code).filter(Boolean);
      topicCodes.push(...subCodes);
      const leafHtml = filteredLeaves.map(leaf => {
        const c = leaf.counts || {};
        const count = treeModeCount(c);
        const checked = state.selectedGroups.has(leaf.group_code) ? 'checked' : '';
        const selected = checked ? ' selected' : '';
        if(isPublicMode()){
          return `<div class="leaf-row public-leaf" data-material-code="${escapeAttr(leaf.group_code)}" title="اضغط لعرض المادة">
            <button type="button" class="material-link leaf-name" data-material-code="${escapeAttr(leaf.group_code)}" title="عرض المادة">${escapeHtml(leaf.name)}</button>
          </div>`;
        }
        return `<div class="leaf-row${selected}" data-material-code="${escapeAttr(leaf.group_code)}" title="اضغط على الاسم لعرض شرح الموضوع، أو ضع علامة لاختيار المجموعة">
          <input type="checkbox" class="leaf-check" data-code="${escapeAttr(leaf.group_code)}" ${checked}>
          <button type="button" class="material-link leaf-name" data-material-code="${escapeAttr(leaf.group_code)}" title="عرض مادة الموضوع">${escapeHtml(leaf.name)}</button>
          <span class="leaf-count">${count}</span>
          <span class="leaf-stats">${escapeHtml(treeModeStatsText(c))}</span>
        </div>`;
      }).join('');
      const subCount = filteredLeaves.reduce((sum, leaf)=>sum + treeModeCount(leaf.counts), 0);
      topicCount += subCount;
      const subCode = `${topic} > ${sub}`;
      return `<details class="subtopic-node" ${query ? 'open' : ''}>
        <summary class="tree-summary" data-material-code="${escapeAttr(subCode)}">
          ${isPublicMode() ? '' : `<input type="checkbox" class="node-check" data-codes="${codesAttr(subCodes)}" aria-label="اختيار كل الموضوع الفرعي">`}
          <span class="material-link summary-title" data-material-code="${escapeAttr(subCode)}" title="عرض المادة">${escapeHtml(sub)}</span>
          <span class="summary-count">${subCount}</span>
        </summary>
        <div class="leaf-list">${leafHtml}</div>
      </details>`;
    }).filter(Boolean).join('');
    if(!subHtml) return '';
    return `<details class="topic-node" ${query ? 'open' : ''}>
      <summary class="tree-summary" data-material-code="${escapeAttr(topic)}">
        ${isPublicMode() ? '' : `<input type="checkbox" class="node-check" data-codes="${codesAttr(topicCodes)}" aria-label="اختيار كل الموضوع">`}
        <span class="material-link summary-title" data-material-code="${escapeAttr(topic)}" title="عرض المادة">${escapeHtml(topic)}</span>
        <span class="summary-count">${topicCount}</span>
      </summary>
      ${subHtml}
    </details>`;
  }).filter(Boolean).join('');

  box.innerHTML = (dynamicHtml + topicHtml) || `<div class="empty-tree">${escapeHtml(treeModeEmptyText())}</div>`;
  $$('.node-check', box).forEach(ch=>{
    ch.addEventListener('click', e=>{
      // لا نمنع التغيير الطبيعي للـ checkbox؛ فقط نمنع فتح/طي الفرع بالخطأ.
      e.stopPropagation();
    });
    ch.addEventListener('change', e=>{
      e.stopPropagation();
      hideHelpGuide();
      const codes = codesFromAttr(ch.dataset.codes);
      setCodesSelection(codes, e.target.checked);
    });
  });
  $$('.material-link', box).forEach(link=>{
    link.addEventListener('click', e=>{
      e.preventDefault();
      e.stopPropagation();
      const code = link.dataset.materialCode || link.closest('[data-material-code]')?.dataset.materialCode;
      if(code) openMaterialForCode(code, true);
    });
    link.addEventListener('keydown', e=>{
      if(e.key === 'Enter' || e.key === ' '){
        e.preventDefault();
        e.stopPropagation();
        const code = link.dataset.materialCode || link.closest('[data-material-code]')?.dataset.materialCode;
        if(code) openMaterialForCode(code, true);
      }
    });
  });
  $$('.leaf-check', box).forEach(ch=>{
    ch.addEventListener('click', e=>{ e.stopPropagation(); });
    ch.addEventListener('change', e=>{
      e.stopPropagation();
      hideHelpGuide();
      const code = e.target.dataset.code;
      if(e.target.checked) state.selectedGroups.add(code); else state.selectedGroups.delete(code);
      renderSelectedCount();
      syncTreeChecks();
    });
  });
  renderSelectedCount();
  syncTreeChecks();
}
function renderSelectedCount(){
  const start = $('#startBtn');
  if(isPublicMode()){
    const selected = $('#selectedCount');
    if(selected) selected.textContent = 'مادة عامة';
    if(start) start.classList.add('hidden');
    return;
  }
  const count = state.selectedGroups.size;
  $('#selectedCount').textContent = `${count} مختار`;
  if(start){
    start.classList.toggle('hidden', count === 0);
  }
}

function formatPercent(pct){
  const n = Number(pct || 0);
  if(!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}

function metricText(count, pct){
  return `${count} (${formatPercent(pct)}%)`;
}

function pctOf(part, total){
  const p = Number(part || 0);
  const t = Number(total || 0);
  if(!t) return 0;
  const raw = p / t * 100;
  const rounded = Math.round(raw * 10) / 10;
  return Number.isInteger(rounded) ? Math.trunc(rounded) : rounded;
}

function setProgressColor(el, pct){
  if(!el) return;
  const safe = Math.max(0, Math.min(100, Number(pct || 0)));
  el.style.width = `${safe}%`;
  el.classList.remove('progress-low','progress-mid','progress-high');
  if(safe >= 80) el.classList.add('progress-high');
  else if(safe >= 45) el.classList.add('progress-mid');
  else el.classList.add('progress-low');
}


function renderCurrentExamProgress(){
  const el = $('#questionProgressFill');
  if(!el) return;
  const total = state.questions.length || 0;
  if(!total){
    el.className = 'question-progress-fill';
    el.innerHTML = '';
    el.style.width = '0%';
    return;
  }
  const counts = {mastered:0, once:0, wrong:0};
  state.questions.forEach(q=>{
    const res = state.answered.get(q.id);
    if(!res) return;
    const status = String(res.status_after || '').trim();
    if(status === 'صحيح') counts.mastered += 1;
    else if(status === 'صح') counts.once += 1;
    else if(status === 'خطأ') counts.wrong += 1;
    else if(res.is_correct) counts.once += 1;
    else counts.wrong += 1;
  });
  const parts = [
    ['mastered', counts.mastered, 'صحيح'],
    ['once', counts.once, 'صح'],
    ['wrong', counts.wrong, 'خطأ'],
  ];
  const html = parts.filter(x=>x[1] > 0).map(([cls,count,title])=>{
    const w = Math.max(0, Math.min(100, count / total * 100));
    return `<span class="progress-segment progress-${cls}" style="width:${w}%" title="${title}: ${count}"></span>`;
  }).join('');
  el.className = 'question-progress-fill segmented-progress';
  el.style.width = '100%';
  el.innerHTML = html;
}

function updateGlobalProgress(pct, answered=null, total=null, counts=null){
  const safe = Math.max(0, Math.min(100, Number(pct || 0)));
  const label = (answered !== null && total !== null)
    ? `التقدم العام: ${formatPercent(safe)}% (${answered}/${total})`
    : `التقدم العام: ${formatPercent(safe)}%`;
  const topText = $('#topProgressText');
  const topFill = $('#topProgressFill');
  const qText = $('#questionGeneralProgress');
  if(topText) topText.textContent = label;
  if(topFill){
    if(counts && total){
      const wrong = Number(counts.wrong || 0);
      const once = Number(counts.once_correct || 0);
      const mastered = Number(counts.mastered || 0);
      const segments = [
        ['mastered', mastered, 'صحيح'],
        ['once', once, 'صح'],
        ['wrong', wrong, 'خطأ'],
      ].filter(x => x[1] > 0).map(([cls, count, title]) => {
        const w = Math.max(0, Math.min(100, count / total * 100));
        return `<span class="progress-segment progress-${cls}" style="width:${w}%" title="${title}: ${count}"></span>`;
      }).join('');
      topFill.className = 'progress-fill segmented-progress';
      topFill.style.width = '100%';
      topFill.innerHTML = segments;
    }else{
      topFill.innerHTML = '';
      topFill.className = 'progress-fill';
      setProgressColor(topFill, safe);
    }
  }
  if(qText) qText.textContent = label;
}

function updateTopCumulative(d){
  const el = $('#topCumulativeText');
  if(!el) return;
  const cumulative = d?.cumulative || {};
  const success = Number(cumulative.success_percent || 0);
  const wrong = Number(cumulative.wrong_out_of_30 ?? cumulative.total_wrong ?? 0);
  el.textContent = `النجاح التراكمي: ${formatPercent(success)}% (${wrong} أخطاء)`;
}

function dashboardProgressSegments(counts, total){
  const c = counts || {};
  const t = Number(total || 0);
  if(!t) return '';
  const parts = [
    ['mastered', Number(c.mastered || 0), 'صحيح'],
    ['once', Number(c.once_correct || 0), 'صح'],
    ['wrong', Number(c.wrong || 0), 'خطأ'],
  ];
  return parts.filter(x => x[1] > 0).map(([cls, count, title])=>{
    const w = Math.max(0, Math.min(100, count / t * 100));
    return `<span class="progress-segment progress-${cls}" style="width:${w}%" title="${title}: ${count}"></span>`;
  }).join('');
}

function renderDashboard(){
  hideHelpGuide();
  const d = state.dashboard;
  if(!d) return;
  $('#todayBadge').textContent = d.today.date;
  const c = d.status_counts || {};
  const total = Number(d.progress_total_count ?? d.total_visible ?? 0);
  const answered = Number(d.progress_answered_count ?? c.answered ?? 0);
  updateGlobalProgress(d.progress_percent || 0, answered, total, c);
  updateTopCumulative(d);
  const cumulative = d.cumulative || {};
  const today = d.today || {};
  const dailyAnswered = Number(today.answered || 0);
  const dailyWrong = Number(today.wrong || 0);
  const dailyOnce = Number(today.once_correct || 0);
  const dailyMastered = Number(today.mastered || 0);
  const cumWrong = Number(c.wrong || 0);
  const cumOnce = Number(c.once_correct || 0);
  const cumMastered = Number(c.mastered || 0);
  const dailyAnsweredPct = pctOf(dailyAnswered, total);
  const cumAnsweredPct = pctOf(answered, total);
  const registrationDate = cumulative.registration_date || d.registration_date || '';

  $('#dashboardBox').innerHTML = `<section class="dashboard-card daily-card compact-card">
    <div class="dashboard-grid daily-grid">
      <div class="metric success-line"><small>النجاح اليومي</small><strong>${escapeHtml(today.success_line || 'نسبة النجاح: 0% - (0 أسئلة خطأ)')}</strong></div>
      <div class="metric"><small>أجبت اليوم</small><strong>${metricText(dailyAnswered, dailyAnsweredPct)}</strong></div>
      <div class="metric wrong-line"><small>أخطاء اليوم</small><strong>${metricText(dailyWrong, pctOf(dailyWrong, dailyAnswered))}</strong></div>
      <div class="metric once-line"><small>صح اليوم</small><strong>${metricText(dailyOnce, pctOf(dailyOnce, dailyAnswered))}</strong></div>
      <div class="metric mastered-line"><small>صحيح اليوم</small><strong>${metricText(dailyMastered, pctOf(dailyMastered, dailyAnswered))}</strong></div>
    </div>
  </section>

  <div class="dashboard-outside-title">
    <h3>الإنجازات المتراكمة</h3>
    <span class="badge">تاريخ التسجيل: ${escapeHtml(registrationDate)}</span>
  </div>
  <section class="dashboard-card cumulative-card compact-card">
    <div class="dashboard-grid cumulative-grid">
      <div class="metric success-line"><small>النجاح التراكمي</small><strong>${escapeHtml(cumulative.success_line || 'نسبة النجاح: 0% - (0 أسئلة خطأ)')}</strong></div>
      <div class="metric"><small>أجبت حتى الآن</small><strong>${metricText(answered, cumAnsweredPct)}</strong></div>
      <div class="metric wrong-line"><small>أخطاء متراكمة</small><strong>${metricText(cumWrong, pctOf(cumWrong, answered))}</strong></div>
      <div class="metric once-line"><small>صح</small><strong>${metricText(cumOnce, pctOf(cumOnce, answered))}</strong></div>
      <div class="metric mastered-line"><small>صحيح</small><strong>${metricText(cumMastered, pctOf(cumMastered, answered))}</strong></div>
    </div>
  </section>`;
}

function setAuthorizedLinks(){
  for(const id of ['csvLink','summaryLink']){
    const a = $('#'+id);
    if(a){
      a.onclick = async (e)=>{
        e.preventDefault();
        const href = a.getAttribute('href');
        const res = await fetch(href, {headers:{Authorization:`Bearer ${state.token}`}});
        if(!res.ok){ toast('تعذر إنشاء التقرير'); return; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const temp = document.createElement('a');
        temp.href = url;
        temp.download = href.includes('csv') ? 'history.csv' : 'summary.txt';
        temp.click();
        URL.revokeObjectURL(url);
      };
    }
  }
}

async function refreshAll(){
  try{
    if(isPublicMode()){
      state.config = await api('/api/public-config');
      renderTree();
      showPublicMaterialStart();
      return;
    }
    // If a desktop-program student file was copied while the user is logged in,
    // import it before refreshing the dashboard. This makes the "تحديث" button
    // update the web view from Files/students/<username>.json.
    try{ await api('/api/sync/legacy', {method:'POST'}); }catch(_e){}
    state.config = await api('/api/config');
    state.dashboard = await api('/api/dashboard');
    renderTree();
    renderDashboard();
  }catch(e){toast(e.message)}
}

async function startExam(mode='exam'){
  hideHelpGuide();
  if(isPublicMode()){ toast('هذا الدخول مخصص لعرض المادة فقط. للتدرب والإنجازات اضغط تسجيل.'); return; }
  if(hasActiveUnfinishedExam() && !confirmLeaveExam('بدء امتحان / مراجعة جديدة')) return;
  const selected_group_codes = Array.from(state.selectedGroups);
  if(!selected_group_codes.length){
    toast('اختر مجموعة واحدة على الأقل من الشجرة.');
    return;
  }
  try{
    const data = await api('/api/exam/start', {method:'POST', body:JSON.stringify({
      selected_group_codes,
      mode,
      target_size: mode==='exam' ? 30 : 100,
      allow_fill: mode==='exam'
    })});
    if(!data.questions || !data.questions.length){ toast(data.message || 'لا توجد أسئلة.'); return; }
    state.sessionId = data.session_id;
    state.viewMode = mode === 'exam' ? 'exam' : 'review';
    state.questions = data.questions;
    state.currentIndex = 0;
    state.answered.clear();
    state.currentCorrect = 0;
    state.currentWrong = 0;
    state.examTimedOut = false;
    setMaterialView(false);
    state.materialHistory = [];
    if(mode === 'exam') startExamTimer(45 * 60); else stopExamTimer();
    setExamRunning(true);
    $('#welcomeBox').classList.add('hidden');
    $('#questionCard').classList.remove('hidden');
    $('#examResultBox').classList.add('hidden');
    $('#examResultBox').innerHTML = '';
    $('#questionPanelTitle').textContent = mode==='errors' ? 'مراجعة الأخطاء' : mode==='favorites' ? 'مراجعة المحفوظات' : 'امتحان';
    hideMaterialBox(true);
    showQuestion();
    setPanel(1);
    toast(`تم تجهيز ${data.questions.length} سؤال.`);
  }catch(e){toast(e.message)}
}

function showQuestion(){
  hideHelpGuide();
  setMaterialView(false);
  setExamRunning(true);
  const qp = document.querySelector('.question-panel');
  if(qp) qp.classList.add('exam-active');
  const q = state.questions[state.currentIndex];
  if(!q) return;
  hideMaterialBox(true);
  const st = statusIcon(q.status, q.favorite);
  $('#questionStatus').textContent = st;
  const inlineStatus = $('#questionStatusInline');
  if(inlineStatus) inlineStatus.textContent = st;
  $('#questionText').textContent = `${q.number}. ${q.question}`;
  $('#examProgress').textContent = `سؤال ${state.currentIndex+1}/${state.questions.length}`;
  renderCurrentExamProgress();
  if(state.dashboard) updateGlobalProgress(state.dashboard.progress_percent || 0, state.dashboard.progress_answered_count ?? state.dashboard.status_counts?.answered ?? 0, state.dashboard.progress_total_count ?? state.dashboard.total_visible ?? 0, state.dashboard.status_counts);
  updateExamScore();
  $('#favoriteBtn').textContent = q.favorite ? '★' : '☆';
  $('#favoriteBtn').classList.toggle('saved', !!q.favorite);
  const imgWrap = $('#imageWrap');
  const img = $('#questionImage');
  const imageUrls = normalizeUrlList([...(Array.isArray(q.image_urls) ? q.image_urls : []), q.image_url, q.image_remote_url]);
  imgWrap.classList.remove('image-missing');
  if(imageUrls.length){
    $('#imageDescription').textContent = q.image_description || '';
    imgWrap.classList.remove('hidden');
    setupImageFallback(img, imageUrls, ()=>{
      imgWrap.classList.add('image-missing');
      $('#imageDescription').textContent = q.image_description || 'تعذر تحميل الصورة من رابطها الأصلي. تأكد من الاتصال بالإنترنت أو من أن الرابط ما زال متاحاً.';
    });
  }else{
    img.removeAttribute('src');
    imgWrap.classList.add('hidden');
  }
  const isReview = state.viewMode === 'review';
  let answered = state.answered.get(q.id);
  if(isReview && !answered){
    answered = {selected_key:'', correct_key:q.correct_key || '', is_correct:true, status_after:q.status || '', explanation:q.explanation || ''};
  }
  const qExplainBox = $('#questionExplanationBox');
  if(qExplainBox){
    qExplainBox.classList.add('hidden');
    qExplainBox.textContent = '';
  }
  $('#answersBox').innerHTML = (q.choices||[]).map(c=>{
    const disabled = answered ? 'disabled' : '';
    const checked = answered && answered.selected_key === c.key ? 'checked' : '';
    let cls = '';
    if(answered){
      if(c.key === answered.correct_key) cls = ' correct';
      if(c.key === answered.selected_key && !answered.is_correct) cls = ' wrong';
    }
    return `<label class="answer-option${cls}">
      <input type="radio" name="answer" value="${escapeAttr(c.key)}" ${checked} ${disabled}>
      <span class="answer-text"><span class="answer-key">${escapeHtml(c.key)}.</span> ${escapeHtml(c.text)}</span>
    </label>`;
  }).join('');
  updateQuestionButtons(!!answered);
  if(answered){
    if(state.viewMode === 'exam' && isExamComplete()) showExamResult();
  } else {
    $('#examResultBox').classList.add('hidden');
  }
}

function updateQuestionButtons(answered){
  const isLast = state.currentIndex >= state.questions.length - 1;
  const isReview = state.viewMode === 'review';
  const locked = answered || isReview || state.examTimedOut;
  $('#checkBtn').classList.toggle('hidden', locked);
  $('#checkBtn').disabled = locked;
  $('#explainBtn').classList.toggle('hidden', !(answered || isReview));
  $('#explainBtn').disabled = !(answered || isReview);
  $('#nextBtn').classList.toggle('hidden', !(answered || isReview) || isLast || state.examTimedOut);
  $('#nextBtn').disabled = !(answered || isReview) || isLast || state.examTimedOut;
}

function isExamComplete(){
  return state.questions.length > 0 && state.answered.size >= state.questions.length;
}

function hasActiveUnfinishedExam(){
  return state.viewMode === 'exam' && state.questions.length > 0 && !isExamComplete();
}

function confirmLeaveExam(reason=''){
  if(!hasActiveUnfinishedExam()) return true;
  const extra = reason ? `\n\nالعملية المطلوبة: ${reason}` : '';
  return window.confirm(`يوجد امتحان جارٍ لم ينتهِ بعد. إذا خرجت الآن قد تفقد متابعة الامتحان الحالي.${extra}\n\nهل تريد الخروج من الامتحان؟`);
}

function resetExamView(){
  stopExamTimer();
  setExamRunning(false);
  state.sessionId = null;
  state.questions = [];
  state.currentIndex = 0;
  state.answered.clear();
  state.currentCorrect = 0;
  state.currentWrong = 0;
  state.materialHistory = [];
  const qp = document.querySelector('.question-panel');
  if(qp) qp.classList.remove('exam-active');
}

function showExamResult(){
  stopExamTimer(false);
  const total = state.questions.length;
  const correct = state.currentCorrect;
  const wrong = state.currentWrong;
  const pct = total ? Math.round(correct / total * 100) : 0;
  const box = $('#examResultBox');
  box.innerHTML = `<h3>نتيجة الامتحان</h3>
    <div class="result-grid">
      <div><small>عدد الأسئلة</small><strong>${total}</strong></div>
      <div><small>صحيح</small><strong>${correct}</strong></div>
      <div><small>أخطاء</small><strong>${wrong}</strong></div>
      <div><small>نسبة النجاح</small><strong>${pct}%</strong></div>
    </div>
    <button id="newExamFromResultBtn" class="primary" type="button">ابدأ امتحان جديد</button>`;
  box.classList.remove('hidden');
  const btn = $('#newExamFromResultBtn');
  if(btn) btn.onclick = ()=>startExam(state.examMode || 'exam');
  $('#questionStatus').textContent = `انتهى الامتحان — ${pct}%`;
}

function setExamMode(mode){
  if(isPublicMode()){
    state.examMode = 'exam';
    renderSelectedCount();
    if(state.config) renderTree();
    return;
  }
  if(mode !== state.examMode && hasActiveUnfinishedExam() && !confirmLeaveExam('تغيير تبويب المواضيع')){
    return;
  }
  if(mode !== state.examMode){
    resetExamView();
    state.viewMode = 'exam';
    showWelcomeBox();
    state.selectedGroups.clear();
  }
  state.examMode = mode;
  const map = {exam:'#modeAllBtn', errors:'#modeErrorsBtn', favorites:'#modeFavoritesBtn'};
  Object.entries(map).forEach(([m, sel])=>{
    const btn = $(sel);
    if(btn) btn.classList.toggle('active', m === mode);
  });
  const start = $('#startBtn');
  if(start){
    start.textContent = mode === 'errors' ? 'ابدأ مراجعة الأخطاء' : mode === 'favorites' ? 'ابدأ مراجعة المحفوظات' : 'إمْــــتَـــــــــحِـــــنْـــــــــــي';
  }
  renderSelectedCount();
  if(state.config) renderTree();
}

function studentDisplayName(){
  const raw = String(state.me?.full_name || state.me?.username || 'طالبنا').trim();
  return raw || 'طالبنا';
}

function genderForms(){
  const female = state.me?.gender === 'female';
  return female ? {
    dear:'عزيزتي', you:'أنتِ', read:'اقرئي', focus:'ركّزي', review:'راجعي', continue:'استمري', finished:'أنهيتِ', can:'يمكنكِ', weak:'لديكِ', didNot:'لم تدرسيها', ready:'جاهزة', start:'ابدئي', move:'انتقلي', keep:'حافظي', dontMake:'لا تجعلي'
  } : {
    dear:'عزيزي', you:'أنتَ', read:'اقرأ', focus:'ركّز', review:'راجع', continue:'استمر', finished:'أنهيتَ', can:'يمكنك', weak:'لديك', didNot:'لم تدرسها', ready:'جاهز', start:'ابدأ', move:'انتقل', keep:'حافظ', dontMake:'لا تجعل'
  };
}

function treeLeaves(){
  const leaves = [];
  const tree = state.config?.tree || {};
  Object.entries(tree).forEach(([topic, subs])=>{
    Object.entries(subs || {}).forEach(([sub, items])=>{
      (items || []).forEach(leaf=>{
        if(!leaf) return;
        leaves.push({topic, sub, name:leaf.name || leaf.group_code || '', group_code:leaf.group_code || '', counts:leaf.counts || {}});
      });
    });
  });
  return leaves;
}

function findRecommendedMaterials(limit=4){
  const leaves = treeLeaves().filter(l=>l.group_code);
  if(!leaves.length) return [];

  const decorate = (kind, scoreFn)=>leaves
    .map(l=>Object.assign({}, l, {kind, score:Number(scoreFn(l) || 0)}))
    .filter(l=>l.score > 0)
    .sort((a,b)=>b.score-a.score || String(a.name).localeCompare(String(b.name),'ar'));

  const selected = [];
  const used = new Set();
  const addMany = (items)=>{
    items.forEach(item=>{
      if(selected.length >= limit) return;
      if(!item.group_code || used.has(item.group_code)) return;
      used.add(item.group_code);
      selected.push(item);
    });
  };

  addMany(decorate('weak', l=>l.counts?.wrong));
  addMany(decorate('new', l=>l.counts?.new));
  if(selected.length < limit){
    addMany(leaves.map(l=>Object.assign({kind:'review', score:0}, l)));
  }
  return selected.slice(0, limit);
}

function findRecommendedMaterial(){
  return findRecommendedMaterials(1)[0] || null;
}

function materialPathText(item){
  if(!item) return '';
  const parts = [item.topic, item.sub, item.name].filter(Boolean);
  return parts.join(' ← ');
}

function isOfficialExamReady(d){
  const c = d?.cumulative || {};
  const total = Number(d?.progress_total_count ?? d?.total_visible ?? 0);
  const answered = Number(d?.progress_answered_count ?? d?.status_counts?.answered ?? 0);
  const progressPct = Number(d?.progress_percent || 0);
  const success = Number(c.success_percent || 0);
  const solvedNearlyAll = (total > 0 && answered >= total) || progressPct >= 99 || (total > 0 && answered / total >= 0.99);
  return solvedNearlyAll && success > 88;
}

function pickSentence(list){
  if(!list.length) return '';
  return list[Math.floor(Math.random() * list.length)];
}

function buildStudentWelcomeHtml(){
  const name = studentDisplayName();
  const f = genderForms();
  const d = state.dashboard || {};
  const c = d.status_counts || {};
  const cum = d.cumulative || {};
  const today = d.today || {};
  const total = Number(d.progress_total_count ?? d.total_visible ?? 0);
  const answered = Number(d.progress_answered_count ?? c.answered ?? 0);
  const progress = Number(d.progress_percent || 0);
  const success = Number(cum.success_percent || 0);
  const wrong30 = Number(cum.wrong_out_of_30 ?? cum.total_wrong ?? 0);
  const todayAnswered = Number(today.answered || 0);
  const todayWrong = Number(today.wrong || 0);
  const recs = findRecommendedMaterials(4);
  const rec = recs[0] || null;
  const ready = isOfficialExamReady(d);

  const openingPool = [
    `${f.dear} ${name}، كل دخول للبرنامج فرصة صغيرة لكنها تغيّر النتيجة الكبيرة.`,
    `${name}، الطريق للنجاح لا يحتاج اندفاعاً؛ يحتاج مداومة ذكية وخطوة ثابتة كل يوم.`,
    `${f.dear} ${name}، ${f.you} الآن تبني ثقتك قبل الامتحان، وكل سؤال تقرؤه بوعي يقربك من النجاح.`
  ];

  let advicePool = [];
  if(answered === 0){
    advicePool = [
      `${f.read} المادة أولاً قبل الانتقال إلى الأسئلة بسرعة؛ الفهم الآن يوفر عليك أخطاء كثيرة لاحقاً.`,
      `${f.start} من قراءة الشرح بهدوء، ثم ${f.move} للأسئلة. البداية الصحيحة تجعل التقدم أسرع وأثبت.`,
      `أول خطوة مهمة: ${f.read} القواعد والإشارات، ثم اختبر نفسك. ${f.dontMake} الامتحان أول لقاء لك مع المادة.`
    ];
  }else if(success < 65){
    advicePool = [
      `لا تقلق من النسبة الحالية. المشكلة ليست في القدرة، بل في ترتيب المراجعة. ${f.focus} اليوم على المادة الضعيفة قبل حل أسئلة جديدة.`,
      `الأخطاء الآن مفيدة جداً؛ هي تكشف أين يجب أن تقرأ. ${f.review} الشرح ثم عُد للأسئلة، وسترى فرقاً واضحاً في النجاح التراكمي.`,
      `هذه المرحلة تحتاج صبراً لا استعجالاً. اقرأ المادة التي تعثرت فيها، ثم كرر الأسئلة، فالتحسن الحقيقي يبدأ من فهم سبب الخطأ.`
    ];
  }else if(success < 88){
    advicePool = [
      `أداؤك يتحسن، لكن النجاح التراكمي يحتاج دفعة إضافية. المراجعة المركزة للأخطاء سترفع النسبة أسرع من حل عشوائي.`,
      `${f.continue} بنفس الهدوء، ولا تترك الأخطاء القديمة بلا مراجعة. كل خطأ يتم فهمه اليوم يتحول إلى نقطة قوة في الامتحان.`,
      `أنت قريب من مستوى مطمئن. اقرأ المادة المرتبطة بأخطائك، ثم حل اختباراً قصيراً لترى كيف يتغير المؤشر.`
    ];
  }else if(progress < 99){
    advicePool = [
      `نسبة نجاحك جيدة جداً، لكن لم تكتمل التغطية بعد. أكمل المواد غير المحلولة حتى لا تفاجئك أسئلة جديدة في الامتحان.`,
      `مستواك مطمئن، والمرحلة الآن ليست كثرة حل فقط؛ المرحلة هي إغلاق الفراغات الصغيرة في الشجرة.`,
      `حافظ على الجودة العالية، ووجّه جهدك للمواد التي لم تأخذ حقها بعد. إكمال الشجرة يثبت النجاح التراكمي.`
    ];
  }else{
    advicePool = [
      `وصلت إلى مرحلة متقدمة. لا تترك المراجعة اليومية؛ الثبات قبل الامتحان أهم من الاندفاع في آخر يوم.`,
      `المستوى قوي، والهدف الآن تثبيت الذاكرة: مراجعة الأخطاء والإشارات تكفي لتبقى النتيجة مستقرة.`,
      `${f.continue} بمراجعة قصيرة ومنظمة، فالمتمكن لا يترك التفاصيل الصغيرة قبل الامتحان.`
    ];
  }

  const materialSentence = recs.length ? `<div class="welcome-focus-title">المادة التي يظهر فيها ضعفك هي:</div>
    <div class="welcome-recommendation-list">
      ${recs.map(item=>{
        const path = materialPathText(item);
        const label = item.kind === 'weak'
          ? `أخطاء: ${item.score}`
          : item.kind === 'new'
            ? `لم تُحلّ: ${item.score}`
            : 'مراجعة';
        const note = item.kind === 'weak'
          ? 'ابدأ بها الآن؛ فهم سبب الخطأ يرفع النجاح التراكمي بسرعة.'
          : item.kind === 'new'
            ? 'اقرأها قبل الأسئلة حتى لا تبقى فراغاً في الشجرة.'
            : 'مراجعة قصيرة تحفظ المستوى.';
        return `<button type="button" class="welcome-material-link" data-code="${escapeAttr(item.group_code)}">
          <span class="welcome-material-path">${escapeHtml(path)}</span>
          <span class="welcome-material-meta">${escapeHtml(label)} — ${escapeHtml(note)}</span>
        </button>`;
      }).join('')}
    </div>
    <div class="welcome-focus-hint">اضغط على أي مادة للانتقال مباشرة إلى شرحها. إذا أخذت هذه النصيحة بجدية فقد تغيّر مسار تقدمك، وخاصة النجاح التراكمي.</div>`
    : `اختر مادة من الشجرة وابدأ بالشرح قبل الأسئلة.`;

  const dailySentence = todayAnswered > 0
    ? (todayWrong > 0
        ? `اليوم أجبت على ${todayAnswered} سؤال، وفيها ${todayWrong} أخطاء. هذه ليست خسارة؛ هذه خريطة واضحة لما يجب مراجعته الآن.`
        : `ممتاز، اليوم أجبت على ${todayAnswered} سؤالاً بلا أخطاء ظاهرة. ${f.keep} على هذه الوتيرة و${f.review} حتى لا تنسى.`)
    : `لم تبدأ مراجعة اليوم بعد. عشر دقائق مركزة الآن أفضل من تأجيل طويل يضعف الثبات.`;

  const readyHtml = ready ? `<div class="exam-ready-suggestion">
      <strong>اقتراح مهم:</strong>
      بما أنك ${f.ready} تقريباً، وقد وصلت إلى ${formatPercent(progress)}% من الحل مع نجاح تراكمي ${formatPercent(success)}%، فالبرنامج يقترح أن تتقدم للامتحان الرسمي لأن مستواك يدل على تمكن واضح.
    </div>` : '';

  return `<div class="student-welcome-card">
    <div class="welcome-kicker">بداية اليوم</div>
    <h3>${escapeHtml(pickSentence(openingPool))}</h3>
    <p>${escapeHtml(pickSentence(advicePool))}</p>
    <div class="welcome-focus">${materialSentence}</div>
    <div class="welcome-daily-note">${escapeHtml(dailySentence)}</div>
    <div class="welcome-mini-stats">
      <span>التقدم العام: <strong>${formatPercent(progress)}%</strong>${total ? ` (${answered}/${total})` : ''}</span>
      <span>النجاح التراكمي: <strong>${formatPercent(success)}%</strong> (${wrong30} أخطاء)</span>
    </div>
    ${readyHtml}
  </div>`;
}

function showWelcomeBox(){
  hideHelpGuide();
  setExamRunning(false);
  if(isPublicMode()){ showPublicMaterialStart(); return; }
  setMaterialView(false);
  const qp = document.querySelector('.question-panel');
  if(qp) qp.classList.remove('exam-active');
  $('#questionPanelTitle').textContent = 'السؤال';
  $('#questionStatus').textContent = 'جاهز';
  const welcome = $('#welcomeBox');
  if(welcome){
    welcome.classList.add('student-welcome');
    welcome.innerHTML = buildStudentWelcomeHtml();
    welcome.classList.remove('hidden');
    $$('.welcome-material-link', welcome).forEach(btn=>{
      btn.onclick = ()=>openMaterialForCode(btn.dataset.code, true);
    });
  }
  $('#questionCard').classList.add('hidden');
  $('#examResultBox').classList.add('hidden');
  hideMaterialBox(true);
}

function openProfileModal(){
  if(isPublicMode()) return;
  if(!state.me) return;
  const avatar = state.me.gender === 'female' ? '👩‍🎓' : '👨‍🎓';
  $('#profileAvatarBig').textContent = avatar;
  $('#profileNameText').textContent = state.me.full_name || '';
  $('#profileUserText').textContent = `${state.me.username || ''} | ${state.me.license_degree || ''}`;
  $('#profileFullName').value = state.me.full_name || '';
  $('#profileLicense').value = state.me.license_degree || 'B';
  $('#profileGender').value = state.me.gender || 'male';
  $('#profilePassword').value = '';
  $('#profileModal').classList.remove('hidden');
}

function closeProfileModal(){
  $('#profileModal').classList.add('hidden');
}

async function saveProfile(e){
  e.preventDefault();
  const requestedLicense = $('#profileLicense').value;
  if(hasActiveUnfinishedExam() && requestedLicense !== state.me.license_degree && !confirmLeaveExam('تغيير نوع الرخصة من بيانات المستخدم')) return;
  const payload = {
    full_name: $('#profileFullName').value,
    license_degree: requestedLicense,
    gender: $('#profileGender').value,
  };
  const pw = $('#profilePassword').value;
  if(pw) payload.password = pw;
  try{
    const oldLicense = state.me.license_degree;
    await api('/api/profile', {method:'POST', body:JSON.stringify(payload)});
    if(requestedLicense !== oldLicense){
      state.selectedGroups.clear();
      resetExamView();
    }
    closeProfileModal();
    await loadApp();
    toast('تم حفظ بيانات المستخدم.');
  }catch(err){ toast(err.message); }
}

function statusIcon(status, fav){
  let icon = '🆕 جديد';
  if(status === 'خطأ') icon = '❌ خطأ';
  if(status === 'صح') icon = '🟢 صح';
  if(status === 'صحيح') icon = '✅ صحيح';
  if(fav) icon += ' ⭐';
  return icon;
}

function formatTimer(seconds){
  const safe = Math.max(0, Number(seconds || 0));
  const m = Math.floor(safe / 60);
  const sec = safe % 60;
  return `${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
}

function updateTimerDisplay(){
  const el = $('#examTimer');
  if(!el) return;
  if(state.viewMode !== 'exam' || !state.questions.length){
    el.textContent = '';
    el.classList.remove('timer-warn');
    return;
  }
  el.textContent = `الوقت: ${formatTimer(state.examTimerSeconds)}`;
  el.classList.toggle('timer-warn', state.examTimerSeconds <= 5 * 60);
}

function startExamTimer(seconds=45*60){
  stopExamTimer(false);
  state.examTimerSeconds = seconds;
  updateTimerDisplay();
  state.examTimerHandle = window.setInterval(()=>{
    state.examTimerSeconds = Math.max(0, state.examTimerSeconds - 1);
    updateTimerDisplay();
    if(state.examTimerSeconds <= 0){
      stopExamTimer(false);
      state.examTimedOut = true;
      toast('انتهى وقت الامتحان.');
      showExamResult();
      updateQuestionButtons(true);
    }
  }, 1000);
}

function stopExamTimer(reset=true){
  if(state.examTimerHandle){
    clearInterval(state.examTimerHandle);
    state.examTimerHandle = null;
  }
  if(reset){
    state.examTimerSeconds = 45 * 60;
    updateTimerDisplay();
  }
}

function setExamRunning(active){
  const app = $('#appScreen');
  if(app) app.classList.toggle('exam-running', !!active);
  document.body.classList.toggle('exam-running', !!active);
}

function normalizeAnswerKey(key){
  return String(key || '').trim()
    .replace('א','أ').replace('ב','ب').replace('ג','ج').replace('ד','د');
}

function stripIntroFromCorrectExplanation(text){
  let s = String(text || '').trim();
  s = s.replace(/^\s*(?:الإجابة|الاجابة)\s+الصحيحة\s+هي\s+[^\n:：]*?(?:لأنّ|لأن|لان)\s*[:：]?\s*/i, '').trim();
  return s;
}

function splitQuestionExplanation(raw){
  const text = String(raw || '').trim();
  if(!text) return {correct:'', wrongs:''};
  const marker = /\n\s*و?أ?ما\s+باقي\s+الإجابات\s+خاطئة\s+لأنّ?\s*[:：]?/i;
  const m = text.match(marker);
  if(m){
    return {
      correct: stripIntroFromCorrectExplanation(text.slice(0, m.index)).trim(),
      wrongs: text.slice((m.index || 0) + m[0].length).trim()
    };
  }
  return {correct: stripIntroFromCorrectExplanation(text), wrongs:''};
}

function formatQuestionExplanation(q, fallback=''){
  q = q || {};
  const answered = state.answered.get(q.id) || {};
  const correctKey = normalizeAnswerKey(q.correct_key || answered.correct_key || '');
  const correctAnswer = String(q.correct_answer || answered.correct_answer || '').trim();
  const raw = String(q.explanation || answered.explanation || fallback || '').trim();
  const parts = splitQuestionExplanation(raw);
  const keyPart = correctKey ? `(${correctKey})` : '';
  const answerPart = correctAnswer ? `${keyPart ? ' — ' : ''}"${correctAnswer}"` : '';
  const headline = `${keyPart}${answerPart}`.trim() || 'الإجابة الصحيحة';
  const correctBody = parts.correct || raw || 'لا يوجد شرح مفصل محفوظ لهذه الإجابة.';
  let result = `الإجابة الصحيحة هي ${headline} لأن:\n"${correctBody}"`;
  if(parts.wrongs){
    result += `\n\nوأما باقي الإجابات خاطئة لأن:\n${parts.wrongs}`;
  }else{
    const choices = Array.isArray(q.choices) ? q.choices : [];
    const wrongLines = choices
      .filter(c=>normalizeAnswerKey(c.key) && normalizeAnswerKey(c.key) !== correctKey)
      .map(c=>`(${normalizeAnswerKey(c.key)}) "${c.text || ''}" ليست الإجابة الصحيحة بحسب قاعدة السؤال.`);
    if(wrongLines.length){
      result += `\n\nوأما باقي الإجابات خاطئة لأن:\n${wrongLines.join('\n')}`;
    }
  }
  return result;
}

function lastMaterialTitleFromCode(code, fallback=''){
  const parts = String(code || '').split(' > ').map(x=>x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(fallback || '').trim();
}

function updateMaterialTopTitle(title){
  const el = $('#materialTopTitle');
  if(!el) return;
  el.textContent = title || '';
  el.classList.toggle('hidden', !title);
}

function updateExamScore(){
  const answered = state.currentCorrect + state.currentWrong;
  const pct = answered ? Math.round(state.currentCorrect / answered * 100) : 0;
  const label = state.viewMode === 'review' ? 'مراجعة' : 'نسبة النجاح';
  $('#examScore').textContent = state.viewMode === 'review' ? `${label}: ${answered} سؤال` : `${label}: ${pct}% (${state.currentWrong} أخطاء)`;
}

async function checkAnswer(){
  if(isPublicMode()){ toast('هذا الدخول مخصص لعرض المادة فقط.'); return; }
  if(state.examTimedOut){ toast('انتهى وقت الامتحان.'); return; }
  const q = state.questions[state.currentIndex];
  const selected = $('input[name="answer"]:checked');
  if(!q || !selected){ toast('اختر إجابة أولاً.'); return; }
  try{
    const res = await api('/api/answer', {method:'POST', body:JSON.stringify({question_id:q.id, selected_key:selected.value, session_id:state.sessionId})});
    state.answered.set(q.id, res);
    q.status = res.status_after;
    q.correct_key = res.correct_key || q.correct_key || '';
    q.correct_answer = res.correct_answer || q.correct_answer || '';
    q.explanation = res.explanation || q.explanation || '';
    if(res.is_correct) state.currentCorrect++; else state.currentWrong++;
    showQuestion();
    await refreshAll();
    toast(res.is_correct ? 'إجابة صحيحة ✓' : 'إجابة خاطئة ✕');
  }catch(e){toast(e.message)}
}

async function toggleFavorite(){
  if(isPublicMode()){ toast('الحفظ يحتاج تسجيل طالب.'); return; }
  const q = state.questions[state.currentIndex];
  if(!q) return;
  try{
    const res = await api('/api/favorite', {method:'POST', body:JSON.stringify({question_id:q.id})});
    q.favorite = res.favorite;
    $('#favoriteBtn').textContent = q.favorite ? '★' : '☆';
    $('#favoriteBtn').classList.toggle('saved', !!q.favorite);
    await refreshAll();
  }catch(e){toast(e.message)}
}

function hideMaterialBox(resetText=false){
  const box = $('#materialBox');
  if(!box) return;
  box.classList.add('hidden');
  const controls = $('#materialNavControls');
  if(controls) controls.classList.add('hidden');
  if(resetText){
    $('#materialTitle').textContent = 'الشرح / التفسير';
    $('#explanationBox').textContent = 'سيظهر هنا شرح السؤال أو مادة الموضوع.';
    updateMaterialTopTitle('');
  }
}

function setMaterialView(active){
  state.materialView = !!active;
  const qp = document.querySelector('.question-panel');
  if(qp){
    qp.classList.toggle('showing-material', !!active);
    if(active) qp.classList.remove('exam-active');
  }
  const topTitle = $('#materialTopTitle');
  if(topTitle) topTitle.classList.toggle('hidden', !active || !topTitle.textContent.trim());
  if(active){
    $('#welcomeBox').classList.add('hidden');
    $('#questionCard').classList.add('hidden');
    $('#examResultBox').classList.add('hidden');
  }
  updateMaterialNavControls();
}

function cleanMaterialText(value){
  let text = String(value || '');
  text = text.replace(/<\/?(b|u|strong|em|i)>/gi, '');
  text = text.replace(/&lt;\/?(b|u|strong|em|i)&gt;/gi, '');
  text = text.replace(/<<\/?(b|u|strong|em|i)>>/gi, '');
  text = text.replace(/<[^>]+>/g, '');
  text = text.replace(/&lt;[^&]*&gt;/g, '');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}


function freshImageUrl(url){
  const raw = String(url || '').trim();
  if(!raw) return '';
  if(raw.startsWith('/images/') || raw.startsWith('images/')){
    // Remove old cache-busting versions before adding the current one.
    // This prevents URLs like ?v=32images&v=32images and forces the browser to request the fresh image.
    const clean = raw.replace(/([?&])v=[^&]*&?/g, '$1').replace(/[?&]$/g, '');
    return clean + (clean.includes('?') ? '&' : '?') + 'v=43remoteimg';
  }
  return raw;
}

function normalizeUrlList(urls){
  return Array.from(new Set((urls || []).map(u=>freshImageUrl(u)).filter(Boolean)));
}

function setupImageFallback(img, urls, onMissing){
  const list = normalizeUrlList(urls);
  let idx = 0;
  img.onerror = ()=>{
    idx += 1;
    if(idx < list.length){
      img.src = list[idx];
    }else{
      img.removeAttribute('src');
      if(onMissing) onMissing();
    }
  };
  img.onload = ()=>{};
  if(list.length) img.src = list[0];
}

function materialImageUrls(item){
  if(!item) return [];
  if(Array.isArray(item.urls)) return normalizeUrlList(item.urls);
  return normalizeUrlList([item.src, item.url, item.image_url, item.remote_url]);
}

function imageKeyFromUrl(url){
  let raw = String(url || '').trim();
  if(!raw) return '';
  raw = raw.split('?', 1)[0].split('#', 1)[0];
  try{ raw = decodeURIComponent(raw); }catch{}
  raw = raw.replace(/\\/g, '/');
  const name = raw.split('/').filter(Boolean).pop() || raw;
  return name.toLowerCase();
}

function theoryImageNumberFromFile(value){
  const m = String(value || '').match(/(\d{3,5})/);
  return m ? m[1] : '';
}

function theoryGovImageUrlCandidatesForFile(value){
  const num = theoryImageNumberFromFile(value);
  if(!num) return [];
  const n = Number(num);
  const folders = [];
  if(n >= 3974 && n <= 3986) folders.push('tq_pic_03');
  if(n >= 3527 && n <= 3973) folders.push('tq_pic_02');
  folders.push('tq_pic_01', 'tq_pic_02', 'tq_pic_03');
  return Array.from(new Set(folders)).map(folder=>`https://www.gov.il/BlobFolder/generalpage/${folder}/he/TQ_PIC_${num}.jpg`);
}

function oldTheoryImageUrlCandidatesForFile(value){
  const num = theoryImageNumberFromFile(value);
  return num ? [`https://tqpic.mot.gov.il/${num}.jpg`, `http://tqpic.mot.gov.il/${num}.jpg`] : [];
}

function imageUrlsForMaterialMarker(value){
  const raw = String(value || '').trim().replace(/^[\\/]+/, '');
  if(!raw) return [];
  const urls = [];
  const old = raw.match(/^http:\/\/tqpic\.mot\.gov\.il\/(\d{3,5})\.(?:jpg|jpeg|png|webp)(?:[?#].*)?$/i);
  if(old){
    urls.push(...theoryGovImageUrlCandidatesForFile(old[1]));
    urls.push(raw.replace(/^http:/i, 'https:'));
    urls.push(raw);
  }else if(/^https?:\/\//i.test(raw)){
    if(/^http:\/\//i.test(raw)) urls.push(raw.replace(/^http:/i, 'https:'));
    urls.push(raw);
    urls.push(...theoryGovImageUrlCandidatesForFile(raw));
  }else{
    urls.push(...theoryGovImageUrlCandidatesForFile(raw));
    urls.push(...oldTheoryImageUrlCandidatesForFile(raw));
  }
  // Local file is kept only as a future fallback. The GitHub package no longer depends on an images folder.
  urls.push(`images/${raw.split('/').map(encodeURIComponent).join('/')}`);
  return normalizeUrlList(urls);
}

function markerImageItem(fileName, caption){
  const file = String(fileName || '').trim().replace(/^[\\/]+/, '');
  if(!file) return null;
  const urls = imageUrlsForMaterialMarker(file);
  if(!urls.length) return null;
  return {
    src: urls[0],
    urls,
    caption: String(caption || '').trim(),
    marker_file: file
  };
}

function renderMaterialContent(container, text, images, emptyMessage){
  const rawText = String(text || '').trim();
  const serverImageItems = Array.isArray(images) ? images : [];
  const html = [];
  const allImageItems = [];
  const usedImageKeys = new Set();

  function rememberItem(item){
    const urls = materialImageUrls(item);
    const key = imageKeyFromUrl(urls[0] || item?.src || item?.url || item?.marker_file || '');
    if(key) usedImageKeys.add(key);
  }

  function pushTextBlock(chunk){
    const clean = String(chunk || '').replace(/\n{3,}/g, '\n\n').trim();
    if(clean){
      html.push(`<div class="material-text">${escapeHtml(clean)}</div>`);
    }
  }

  function pushImageFigure(item, inline=false){
    if(!item) return;
    const urls = materialImageUrls(item);
    if(!urls.length) return;
    const idx = allImageItems.length;
    allImageItems.push(item);
    rememberItem(item);
    const caption = item && (item.caption || item.description || item.title || item.name || '');
    const inlineCls = inline ? ' material-figure-inline' : '';
    html.push(`<figure class="material-figure${inlineCls}"><img data-material-img="${idx}" alt="${escapeAttr(caption || 'صورة المادة')}" />${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`);
  }

  // Supports image markers written inside the material text, for example:
  // [[img:TQ_PIC_3609.jpg]] or [[img:TQ_PIC_3609.jpg|شرح الصورة]]
  const markerRe = /\[\[\s*(?:img|image|صورة)\s*:\s*([^\]|]+?)(?:\|([^\]]*?))?\s*\]\]/gi;
  let last = 0;
  let match;
  let foundMarker = false;
  while((match = markerRe.exec(rawText)) !== null){
    foundMarker = true;
    pushTextBlock(rawText.slice(last, match.index));
    pushImageFigure(markerImageItem(match[1], match[2] || ''), true);
    last = markerRe.lastIndex;
  }
  if(foundMarker){
    pushTextBlock(rawText.slice(last));
  }else{
    pushTextBlock(rawText);
  }

  const extraImages = [];
  serverImageItems.forEach(item=>{
    const urls = materialImageUrls(item);
    if(!urls.length) return;
    const key = imageKeyFromUrl(urls[0]);
    if(key && usedImageKeys.has(key)) return;
    usedImageKeys.add(key);
    extraImages.push(item);
  });
  if(extraImages.length){
    html.push('<div class="material-images">');
    extraImages.forEach(item=>pushImageFigure(item, false));
    html.push('</div>');
  }

  if(!html.length){
    html.push(`<div class="material-text">${escapeHtml(emptyMessage || 'لا توجد مادة محفوظة لهذا العنصر.')}</div>`);
  }
  container.innerHTML = html.join('');
  $$('img[data-material-img]', container).forEach(img=>{
    const item = allImageItems[Number(img.dataset.materialImg)] || {};
    setupImageFallback(img, materialImageUrls(item), ()=>{
      const fig = img.closest('figure');
      if(fig){
        fig.innerHTML = `<div class="material-image-missing">تعذر تحميل الصورة من الرابط الأصلي. تأكد من الاتصال بالإنترنت أو من أن الرابط ما زال متاحاً.</div>`;
      }
    });
  });
}

function parentMaterialCode(code){
  const parts = String(code || '').split(' > ').map(x=>x.trim()).filter(Boolean);
  if(parts.length <= 1) return '';
  return parts.slice(0, -1).join(' > ');
}

function materialLeafOrder(){
  return treeLeaves().filter(l=>l.group_code);
}

function currentMaterialLeafIndex(){
  const code = state.currentMaterialGroup;
  if(!code) return -1;
  return materialLeafOrder().findIndex(l=>l.group_code === code);
}

function updateMaterialNavControls(){
  const controls = $('#materialNavControls');
  if(!controls) return;
  const active = !!state.materialView && !$('#materialBox')?.classList.contains('hidden');
  controls.classList.toggle('hidden', !active);
  const leaves = materialLeafOrder();
  const idx = currentMaterialLeafIndex();
  const prevBtn = $('#materialPrevBtn');
  const nextBtn = $('#materialNextBtn');
  if(prevBtn){
    prevBtn.disabled = !(idx > 0);
    prevBtn.title = idx > 0 ? materialPathText(leaves[idx-1]) : 'لا توجد مادة سابقة';
  }
  if(nextBtn){
    nextBtn.disabled = !(idx >= 0 && idx < leaves.length - 1);
    nextBtn.title = (idx >= 0 && idx < leaves.length - 1) ? materialPathText(leaves[idx+1]) : 'لا توجد مادة لاحقة';
  }
}

async function openRelativeMaterial(step){
  const leaves = materialLeafOrder();
  if(!leaves.length) return;
  let idx = currentMaterialLeafIndex();
  if(idx < 0){ idx = step > 0 ? -1 : leaves.length; }
  const next = leaves[idx + step];
  if(!next){
    toast(step > 0 ? 'لا توجد مادة لاحقة.' : 'لا توجد مادة سابقة.');
    updateMaterialNavControls();
    return;
  }
  await openMaterialForCode(next.group_code, true, false);
}

function renderQuestionExplanationText(text){
  const raw = String(text || '').trim();
  if(!raw) return 'لا يوجد شرح.';
  const lines = raw.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  return lines.map(line=>`<p>${escapeHtml(line)}</p>`).join('');
}

function showExplanation(txt, jump=false){
  const qBox = $('#questionExplanationBox');
  if(qBox){
    const alreadyVisible = !qBox.classList.contains('hidden');
    if(alreadyVisible){
      qBox.classList.add('hidden');
      qBox.textContent = '';
      return;
    }
    qBox.innerHTML = renderQuestionExplanationText(txt || 'لا يوجد شرح.');
    qBox.classList.remove('hidden');
    if(jump) setPanel(1);
    // In exam/review mode the general material box is intentionally hidden,
    // so the explanation must stay inside the question card.
    qBox.scrollIntoView({behavior:'smooth', block:'nearest'});
    return;
  }
  const box = $('#materialBox');
  if(!box) return;
  const isVisible = !box.classList.contains('hidden') && $('#materialTitle').textContent === 'شرح السؤال';
  if(isVisible){
    hideMaterialBox(true);
    return;
  }
  $('#materialTitle').textContent = 'شرح السؤال';
  $('#explanationBox').textContent = txt || 'لا يوجد شرح.';
  box.classList.remove('hidden');
  if(jump) setPanel(1);
}

async function openMaterialForCode(code, jump=true, pushHistory=true){
  hideHelpGuide();
  if(!code){ return; }
  if(hasActiveUnfinishedExam() && !confirmLeaveExam('عرض مادة الموضوع')) return;
  if(hasActiveUnfinishedExam()) resetExamView();
  try{
    const previousGroup = state.currentMaterialGroup;
    const inferredParent = parentMaterialCode(code);
    if(pushHistory && previousGroup && previousGroup !== code){
      state.materialHistory.push(previousGroup);
    }else if(pushHistory && inferredParent && inferredParent !== code){
      state.materialHistory.push(inferredParent);
    }
    const data = await api(`/api/material?group_code=${encodeURIComponent(code)}`);
    state.currentMaterialStart = Date.now();
    state.currentMaterialGroup = code;
    state.currentMaterialExpected = data.expected_seconds || 0;
    state.maxScrollPct = 0;
    const lastTitle = lastMaterialTitleFromCode(data.group_code || code, data.title || 'مادة الموضوع');
    $('#materialTitle').textContent = data.title || 'مادة الموضوع';
    updateMaterialTopTitle(lastTitle);
    setExamRunning(false);
    const explanation = $('#explanationBox');
    if(data.type === 'group_list' && Array.isArray(data.groups)){
      explanation.innerHTML = `<ul class="material-line-list">${data.groups.map(g=>`
        <li><button type="button" class="material-line-link" data-code="${escapeAttr(g.group_code)}">${escapeHtml(g.title)}</button></li>`).join('')}</ul>`;
      $$('.material-line-link', explanation).forEach(btn=>{
        btn.onclick = ()=>openMaterialForCode(btn.dataset.code, true);
      });
    }else{
      const text = cleanMaterialText(data.material || data.summary || '');
      renderMaterialContent(explanation, text, data.images || [], `لا توجد مادة محفوظة لهذا العنصر:
${code}`);
    }
    setMaterialView(true);
    $('#materialBox').classList.remove('hidden');
    updateMaterialNavControls();
    if(jump) setPanel(1);
  }catch(e){toast(e.message)}
}

async function closeMaterial(){
  const previous = state.materialHistory.pop();
  if(previous){
    await openMaterialForCode(previous, true, false);
    return;
  }
  if(!isPublicMode() && state.currentMaterialStart && state.currentMaterialGroup){
    const seconds = Math.round((Date.now() - state.currentMaterialStart) / 1000);
    try{
      await api('/api/study', {method:'POST', body:JSON.stringify({group_code:state.currentMaterialGroup, opened_at:new Date(state.currentMaterialStart).toISOString().slice(0,19), closed_at:new Date().toISOString().slice(0,19), active_seconds:seconds, expected_seconds:state.currentMaterialExpected, max_scroll_pct:state.maxScrollPct, reached_end:state.maxScrollPct >= 96})});
    }catch{}
  }
  state.currentMaterialStart = null;
  state.currentMaterialGroup = '';
  hideMaterialBox(true);
  setMaterialView(false);
  showWelcomeBox();
  setPanel(0);
}

function normalizeForSearch(s){
  return String(s || "").toLowerCase().replace(/[إأآا]/g,"ا").replace(/[ى]/g,"ي").replace(/[ة]/g,"ه").replace(/\s+/g," ").trim();
}

function escapeHtml(s){
  return String(s ?? '').replace(/[&<>"]/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
}
function escapeAttr(s){ return escapeHtml(s).replace(/'/g,'&#39;'); }

function bindEvents(){
  fillLicenseSelects();
  const guestLoginBtn = $('#guestLoginBtn');
  if(guestLoginBtn) guestLoginBtn.onclick = async ()=>{
    hideHelpGuide();
    try{
      state.token = '';
      localStorage.removeItem('theory_token');
      sessionStorage.removeItem('theory_token');
      const data = await api('/api/guest-login', {method:'POST', body:JSON.stringify({})});
      state.token = data.token;
      sessionStorage.setItem('theory_token', state.token);
      await loadApp({publicMode:true});
    }catch(err){ toast(err.message); }
  };

  const showRegisterBtn = $('#showRegisterBtn');
  if(showRegisterBtn) showRegisterBtn.onclick = ()=>{ hideHelpGuide(); openRegisterPanel(); };

  const closeRegisterBtn = $('#closeRegisterBtn');
  if(closeRegisterBtn) closeRegisterBtn.onclick = switchToLoginTab;

  const loginTabBtn = $('#loginTabBtn');
  if(loginTabBtn) loginTabBtn.onclick = ()=>showAuthPanelTab('login');
  const newStudentTabBtn = $('#newStudentTabBtn');
  if(newStudentTabBtn) newStudentTabBtn.onclick = ()=>showAuthPanelTab('register');

  const authRegisterPanel = $('#authRegisterPanel');
  if(authRegisterPanel){
    authRegisterPanel.addEventListener('click', e=>{
      if(e.target.id === 'authRegisterPanel') switchToLoginTab();
    });
  }

  const loginForm = $('#loginForm');
  if(loginForm) loginForm.onsubmit = async e=>{
    e.preventDefault();
    try{
      state.token = '';
      state.accessMode = 'student';
      localStorage.removeItem('theory_token');
      sessionStorage.removeItem('theory_token');
      const data = await api('/api/login', {method:'POST', body:JSON.stringify({
        username:$('#loginUsername').value.trim(),
        password:$('#loginPassword').value
      })});
      state.token = data.token;
      sessionStorage.setItem('theory_token', state.token);
      switchToLoginTab();
      await loadApp({publicMode:false});
    }catch(err){ toast(err.message); }
  };

  const registerForm = $('#registerForm');
  if(registerForm) registerForm.onsubmit = async e=>{
    e.preventDefault();
    try{
      state.token = '';
      localStorage.removeItem('theory_token');
      sessionStorage.removeItem('theory_token');
      const data = await api('/api/register', {method:'POST', body:JSON.stringify({
        full_name:$('#regFullName').value.trim(),
        username:$('#regUsername').value.trim(),
        password:$('#regPassword').value,
        license_degree:$('#regLicense').value,
        gender:$('#regGender').value
      })});
      state.token = data.token;
      sessionStorage.setItem('theory_token', state.token);
      switchToLoginTab();
      await loadApp({publicMode:false});
    }catch(err){ toast(err.message); }
  };

  $('#userAvatar').onclick = ()=>{ hideHelpGuide(); openProfileModal(); };
  const helpBtn = $('#helpBtn');
  if(helpBtn) helpBtn.onclick = showHelpGuide;
  $('#closeProfileBtn').onclick = closeProfileModal;
  $('#profileForm').onsubmit = saveProfile;
  $('#profileLogoutBtn').onclick = async ()=>{ if(!confirmLeaveExam('تغيير المستخدم / خروج')) return; await logoutAndShowAuth(); };
  $('#profileModal').addEventListener('click', e=>{ if(e.target.id === 'profileModal') closeProfileModal(); });
  const licenseSelect = $('#licenseSelect');
  if(licenseSelect) licenseSelect.onchange = ()=>{ hideHelpGuide(); changeLicense(); };
  $('#treeSearch').addEventListener('input', e=>{ hideHelpGuide(); state.treeQuery = e.target.value; renderTree(); });
  $('#modeAllBtn').onclick = ()=>{ hideHelpGuide(); setExamMode('exam'); };
  $('#modeErrorsBtn').onclick = ()=>{ hideHelpGuide(); setExamMode('errors'); };
  $('#modeFavoritesBtn').onclick = ()=>{ hideHelpGuide(); setExamMode('favorites'); };
  $('#startBtn').onclick = ()=>startExam(state.examMode || 'exam');
  $('#checkBtn').onclick = ()=>{ hideHelpGuide(); checkAnswer(); };
  $('#favoriteBtn').onclick = ()=>{ hideHelpGuide(); toggleFavorite(); };
  $('#explainBtn').onclick = ()=>{ hideHelpGuide(); const q = state.questions[state.currentIndex]; if(q) showExplanation(formatQuestionExplanation(q), false); };
  $('#nextBtn').onclick = ()=>{ hideHelpGuide(); if(state.currentIndex<state.questions.length-1){ state.currentIndex++; showQuestion(); } };
  const closeMat = $('#closeMaterialBtn');
  if(closeMat) closeMat.onclick = closeMaterial;
  const materialReturn = $('#materialReturnBtn');
  if(materialReturn) materialReturn.onclick = ()=>{ hideHelpGuide(); closeMaterial(); };
  const materialPrev = $('#materialPrevBtn');
  if(materialPrev) materialPrev.onclick = ()=>{ hideHelpGuide(); openRelativeMaterial(-1); };
  const materialNext = $('#materialNextBtn');
  if(materialNext) materialNext.onclick = ()=>{ hideHelpGuide(); openRelativeMaterial(1); };
  $$('.panel-nav button').forEach(btn=>btn.onclick = ()=>{ const idx = Number(btn.dataset.panel); const wasHelp = isHelpVisible(); hideHelpGuide(); if(wasHelp && idx === 1 && !state.questions.length && !state.materialView){ if(isPublicMode()) showPublicMaterialStart(); else showWelcomeBox(); } setPanel(idx); });
  $('#workspace').addEventListener('scroll', ()=>requestAnimationFrame(updateActivePanelByScroll), {passive:true});
  $('#explanationBox').addEventListener('scroll', (e)=>{
    const el = e.target; const max = el.scrollHeight - el.clientHeight;
    const pct = max > 0 ? (el.scrollTop / max * 100) : 100;
    state.maxScrollPct = Math.max(state.maxScrollPct, pct);
  }, {passive:true});

  window.addEventListener('beforeunload', e=>{
    if(hasActiveUnfinishedExam()){
      e.preventDefault();
      e.returnValue = '';
    }
  });

}

async function boot(){
  localStorage.removeItem('theory_token');
  sessionStorage.removeItem('theory_token');
  state.token = '';
  bindEvents();
  setExamMode('exam');
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('service-worker.js').catch(()=>{});
  }
  showAuth();
}

boot();
