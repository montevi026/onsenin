// リスト画面：一覧表示・検索・追加/編集/削除

let items = [];
let editingId = null;

const $ = (sel) => document.querySelector(sel);
const tbody = $("#list tbody");
const dlg = $("#dlg");
const form = $("#item-form");

// ---------------------------------------------------------------- 項目ごとの絞り込み
// select : 登録済みの値から選択（他の絞り込み条件に合わせて選択肢も絞られる）
// text   : 部分一致
// choice : 固定の選択肢
// range  : 日付の期間（〜から〜まで）
const yesNo = (label) => ({
  type: "choice",
  options: [["yes", label], ["no", "空欄"]],
});
const COLUMN_FILTERS = [
  // 入手状況（このブラウザに記録したチェック）
  { key: "collected", type: "choice", value: (it) => collection.has(it.id),
    options: [["yes", "入手済み"], ["no", "未入手"]] },
  { key: "prefecture", type: "select" },
  { key: "musume_name", type: "select" },
  { key: "operator", type: "text" },
  { key: "operator_hours", type: "text" },
  { key: "operator_address", type: "text" },
  { key: "version", type: "text" },
  { key: "image_url", type: "choice", options: [["yes", "あり"], ["no", "なし"]] },
  { key: "status", type: "choice", value: effectiveStatus,
    options: [["発売中", "発売中"], ["発売前", "発売前"], ["終了", "終了"]] },
  { key: "start_date", type: "range" },
  { key: "end_date", type: "range" },
  { key: "picnic", ...yesNo("◯") },
  { key: "sangaku", ...yesNo("◯") },
  { key: "note", type: "text" },
];
const filters = {};  // key → 値（range は {from, to}）

function matchFilter(f, it) {
  const v = filters[f.key];
  const val = f.value ? f.value(it) : it[f.key];
  switch (f.type) {
    case "select":
      return !v || val === v;
    case "text":
      return !v || (val || "").toLowerCase().includes(v.toLowerCase());
    case "choice":
      if (!v) return true;
      if (v === "yes") return !!val;
      if (v === "no") return !val;
      return val === v;
    case "range":
      if (!v || (!v.from && !v.to)) return true;
      if (!val) return false;
      return (!v.from || val >= v.from) && (!v.to || val <= v.to);
  }
  return true;
}

function isActive(f) {
  const v = filters[f.key];
  return f.type === "range" ? !!(v && (v.from || v.to)) : !!v;
}

function matchKeyword(it) {
  const q = $("#q").value.trim().toLowerCase();
  return !q || [it.prefecture, it.musume_name, it.operator, it.operator_hours,
    it.operator_address, it.version, it.note].join(" ").toLowerCase().includes(q);
}

// exceptKey を指定すると、その項目の条件だけ無視する（選択肢の絞り込み用）
function filteredItems(exceptKey = null) {
  const list = sortItems(items).filter((it) => matchKeyword(it) &&
    COLUMN_FILTERS.every((f) => f.key === exceptKey || matchFilter(f, it)));
  return dateSort ? sortByStartDate(list, dateSort) : list;
}

// ---------------------------------------------------------------- 発売日での並べ替え
// 見出し「発売開始日」をクリックするたびに 古い順 → 新しい順 → 元の並び と切り替える。
// 発売日が入力されていないものは一番古いものとみなす（古い順では一番上、新しい順では一番下）。
// 同じ日付は元の並びのまま。選んだ並び順はこのブラウザに記憶し、次に開いたときも使う
const DATE_SORT_KEY = "onsenin.list.dateSort";
let dateSort = null;  // null（元の並び） / "asc"（古い順） / "desc"（新しい順）
try {
  const saved = localStorage.getItem(DATE_SORT_KEY);
  if (saved === "asc" || saved === "desc") dateSort = saved;
} catch { /* 読めない場合は元の並び */ }

function sortByStartDate(list, order) {
  return [...list].sort((a, b) => {
    const cmp = (a.start_date || "").localeCompare(b.start_date || "");  // 空欄は一番古い扱い
    return order === "asc" ? cmp : -cmp;
  });
}

function showDateSort() {
  const th = $("#sort-start-date");
  th.classList.toggle("sorted", !!dateSort);
  th.querySelector(".sort-mark").textContent = { asc: "▲", desc: "▼" }[dateSort] || "";
}
showDateSort();

$("#sort-start-date").addEventListener("click", () => {
  dateSort = { null: "asc", asc: "desc", desc: null }[dateSort];
  try {
    if (dateSort) localStorage.setItem(DATE_SORT_KEY, dateSort);
    else localStorage.removeItem(DATE_SORT_KEY);
  } catch { /* 記憶できなくても並べ替えはする */ }
  showDateSort();
  render();
});

function buildFilterRow() {
  // 見出しの文字（スマホでは見出し行を隠し、絞り込み欄の上に項目名として出す）
  const labels = [...document.querySelectorAll("#list thead tr:first-child th")].map((th) => th.textContent.trim());
  const cells = COLUMN_FILTERS.map((f, i) => {
    let ctrl;
    if (f.type === "select") {
      ctrl = `<select data-filter="${f.key}"></select>`;
    } else if (f.type === "text") {
      ctrl = `<input type="search" data-filter="${f.key}" placeholder="含む文字">`;
    } else if (f.type === "choice") {
      ctrl = `<select data-filter="${f.key}"><option value="">すべて</option>${
        f.options.map(([v, label]) => `<option value="${v}">${label}</option>`).join("")}</select>`;
    } else {
      ctrl = `<input type="date" data-filter="${f.key}" data-bound="from" title="この日から">
              <input type="date" data-filter="${f.key}" data-bound="to" title="この日まで">`;
    }
    return `<th data-label="${escapeHtml(labels[i] || "")}"${f.type === "range" ? ' class="range"' : ""}>${ctrl}</th>`;
  });
  $("#filter-row").innerHTML = cells.join("") + '<th class="admin-only"></th>';
}

// 温泉むすめの並び順：県ごとにまとめ、県は最初に登録された順（＝取り込んだ CSV の順）、
// 県の中は登録順。後から追加した温泉むすめは、同じ県のグループの最後に入る。
function musumeOrder() {
  const prefFirst = new Map();    // 県名 → その県で最初に登録された id
  const musumeFirst = new Map();  // 温泉むすめ → 最初に登録された id
  const musumePref = new Map();   // 温泉むすめ → 県名
  for (const it of items) {
    if (!prefFirst.has(it.prefecture) || it.id < prefFirst.get(it.prefecture)) {
      prefFirst.set(it.prefecture, it.id);
    }
    if (!musumeFirst.has(it.musume_name) || it.id < musumeFirst.get(it.musume_name)) {
      musumeFirst.set(it.musume_name, it.id);
      musumePref.set(it.musume_name, it.prefecture);
    }
  }
  const prefRank = (m) => prefFirst.get(musumePref.get(m)) ?? Infinity;
  return (a, b) => prefRank(a) - prefRank(b) ||
    (musumeFirst.get(a) ?? Infinity) - (musumeFirst.get(b) ?? Infinity);
}

// select 型の選択肢を、他の条件で絞り込んだ結果に含まれる値に更新する
function updateFilterOptions() {
  for (const f of COLUMN_FILTERS.filter((x) => x.type === "select")) {
    const sel = document.querySelector(`[data-filter="${f.key}"]`);
    const current = filters[f.key] || "";
    const values = new Set(filteredItems(f.key).map((it) => it[f.key]).filter(Boolean));
    if (current) values.add(current);
    const sorted = f.key === "prefecture"
      ? [...values].sort((a, b) => PREFECTURES.indexOf(a) - PREFECTURES.indexOf(b))
      : [...values].sort(musumeOrder());
    sel.innerHTML = `<option value="">すべて</option>` +
      sorted.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    sel.value = current;
  }
}

function updateFilterHighlight() {
  for (const f of COLUMN_FILTERS) {
    document.querySelectorAll(`[data-filter="${f.key}"]`)
      .forEach((el) => el.classList.toggle("active", isActive(f)));
  }
  $("#btn-clear").hidden = !COLUMN_FILTERS.some(isActive) && !$("#q").value;
  const n = COLUMN_FILTERS.filter(isActive).length;
  $("#btn-filter-toggle").textContent = n ? `絞り込み（${n}）` : "絞り込み";
  $("#btn-filter-toggle").classList.toggle("active", n > 0);
}

// スマホ表示：絞り込み欄（表の見出し部分）の開閉
$("#btn-filter-toggle").addEventListener("click", () => {
  const open = $(".table-wrap").classList.toggle("filters-open");
  $("#btn-filter-toggle").setAttribute("aria-expanded", String(open));
});

$("#filter-row").addEventListener("input", (e) => {
  const key = e.target.dataset.filter;
  if (!key) return;
  const bound = e.target.dataset.bound;
  if (bound) {
    filters[key] = { ...(filters[key] || {}), [bound]: e.target.value };
  } else {
    filters[key] = e.target.value;
  }
  render();
});

$("#btn-clear").addEventListener("click", () => {
  for (const k of Object.keys(filters)) delete filters[k];
  $("#q").value = "";
  document.querySelectorAll("#filter-row input").forEach((el) => { el.value = ""; });
  render();
});

function initSelects() {
  const opts = PREFECTURES.map((p) => `<option value="${p}">${p}</option>`).join("");
  form.prefecture.innerHTML = `<option value="">選択してください</option>${opts}`;
  buildFilterRow();
}

function bookImage(it) {
  return `<img src="${it.image_url}" width="150" alt="${escapeHtml(it.musume_name)} ${escapeHtml(it.version)}" loading="lazy">`;
}

// スマホのカード表示用：発売期間（例: 2025-04-01〜2025-06-30）と部活動のタグ
function mobileMeta(it) {
  const dates = it.start_date || it.end_date ? `${it.start_date || ""}〜${it.end_date || ""}` : "";
  const tags = [it.picnic && "ピクニック部", it.sangaku && "山岳部"].filter(Boolean)
    .map((t) => `<span class="tag">${t}</span>`).join("");
  return dates || tags ? `<span class="m-only">${escapeHtml(dates)}${tags}</span>` : "";
}

function render() {
  const list = filteredItems();
  // 各セルの class は、スマホのカード表示で配置を決めるのに使う（style.css）
  tbody.innerHTML = list.map((it) => `
    <tr id="item-${it.id}" data-address="${escapeHtml(it.operator_address)}"
        class="${effectiveStatus(it) === "終了" ? "ended" : ""} ${collection.has(it.id) ? "is-collected" : ""}">
      <td class="c collect-col"><label class="collect-label"><input type="checkbox" data-collect="${it.id}"
        ${collection.has(it.id) ? "checked" : ""} aria-label="入手済み"><span class="m-only">入手</span></label></td>
      <td class="c pref">${escapeHtml(it.prefecture)}</td>
      <td class="musume"><span class="m-only m-pref">${escapeHtml(it.prefecture)}</span>${escapeHtml(it.musume_name)}</td>
      <td class="operator">${escapeHtml(it.operator)}</td>
      <td class="hours">${escapeHtml(it.operator_hours)}</td>
      <td class="address">${escapeHtml(it.operator_address)}</td>
      <td class="version">${escapeHtml(it.version)}</td>
      <td class="c img">${it.image_url
        ? (it.operator_address
          // 書影をクリックすると、マップでその事業者の場所を拡大して表示する
          ? `<a href="${MAP_URL}#addr=${encodeURIComponent(it.operator_address.trim())}" title="マップで表示">${bookImage(it)}</a>`
          : bookImage(it))
        : `<span class="noimg">画像なし</span>`}</td>
      <td class="c status">${statusBadge(effectiveStatus(it))}</td>
      <td class="c start">${it.start_date ? `<span class="pc-only">${escapeHtml(it.start_date)}</span>` : ""}${mobileMeta(it)}</td>
      <td class="c end">${escapeHtml(it.end_date || "")}</td>
      <td class="c club">${it.picnic ? "◯" : ""}</td>
      <td class="c club">${it.sangaku ? "◯" : ""}</td>
      <td class="note">${escapeHtml(it.note || "")}</td>
      <td class="c actions admin-only">
        <button class="btn small" data-edit="${it.id}">編集</button>
        <button class="btn small danger" data-delete="${it.id}">削除</button>
      </td>
    </tr>`).join("");
  $("#count").textContent = `${list.length} / ${items.length} 件`;
  updateCollectedCount();
  $("#empty").hidden = items.length > 0;
  updateDatalists();
  updateFilterOptions();
  updateFilterHighlight();
}

function updateDatalists() {
  updateFormLists();
}

// 追加・編集画面の候補の絞り込み（並びは登録順＝取り込んだ CSV の順。候補にない名前も入力できる）
//   温泉むすめ：選んだ県の温泉むすめ（県が未選択なら全員）
//   取扱事業者：選んだ県の事業者。さらに温泉むすめが選ばれていれば、その温泉むすめの御泉印を扱う事業者
//               （登録のない新しい温泉むすめが入力された場合は、県の事業者すべて）
function updateFormLists() {
  const pref = form.prefecture.value;
  const musume = form.musume_name.value.trim();
  const inPref = sortById(items).filter((it) => !pref || it.prefecture === pref);
  const ofMusume = inPref.filter((it) => it.musume_name === musume);
  const options = (list, key) => [...new Set(list.map((it) => it[key]).filter(Boolean))]
    .map((v) => `<option value="${escapeHtml(v)}">`).join("");
  $("#musume-list").innerHTML = options(inPref, "musume_name");
  $("#operator-list").innerHTML = options(ofMusume.length ? ofMusume : inPref, "operator");
}

const sortById = (list) => [...list].sort((a, b) => a.id - b.id);

// マップからの遷移（/#addr=住所 または /#item-ID）で該当行を強調してスクロール
function highlightFromHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (!hash) return;
  let rows = [];
  if (hash.startsWith("addr=")) {
    const addr = hash.slice(5);
    rows = [...tbody.querySelectorAll("tr")].filter((tr) => tr.dataset.address === addr);
  } else {
    const tr = document.getElementById(hash);
    if (tr) rows = [tr];
  }
  document.querySelectorAll("tr.highlight").forEach((tr) => tr.classList.remove("highlight"));
  if (!rows.length) return;
  rows.forEach((tr) => tr.classList.add("highlight"));
  rows[0].scrollIntoView({ behavior: "smooth", block: "center" });
  // 念のため、スクロール後に該当行が表の表示範囲に入っていなければ位置を合わせ直す
  setTimeout(() => {
    const wrap = $(".table-wrap").getBoundingClientRect();
    const r = rows[0].getBoundingClientRect();
    if (r.top < wrap.top || r.bottom > wrap.bottom) rows[0].scrollIntoView({ block: "center" });
  }, 1500);
}

// ---------------------------------------------------------------- ダイアログ

function openDialog(item = null) {
  editingId = item ? item.id : null;
  form.reset();
  $("#form-error").hidden = true;
  $("#operator-hint").hidden = true;
  $("#master-hint").hidden = true;
  $("#drop-status").hidden = true;
  autoFilled = null;
  $("#dlg-title").textContent = item ? "御泉印を編集" : "御泉印を追加";
  const preview = $("#preview");
  preview.hidden = true;
  $("#remove-image-wrap").hidden = true;
  if (item) {
    for (const key of ["prefecture", "musume_name", "operator", "operator_hours",
      "operator_address", "version", "status", "start_date", "end_date", "note"]) {
      form[key].value = item[key] || "";
    }
    form.picnic.checked = item.picnic;
    form.sangaku.checked = item.sangaku;
    if (item.image_url) {
      preview.src = item.image_url;
      preview.hidden = false;
      $("#remove-image-wrap").hidden = false;
    }
  }
  updateFormLists();
  dlg.showModal();
}

form.image.addEventListener("change", () => {
  const file = form.image.files[0];
  const preview = $("#preview");
  if (file) {
    form.image_url.value = "";  // ファイルを選び直したら、ドロップされた URL は使わない
    $("#drop-status").hidden = true;
    preview.src = URL.createObjectURL(file);
    preview.hidden = false;
  }
});

// ---------------------------------------------------------------- 書影のドラッグ＆ドロップ
// Chrome などから画像をドロップすると、画像ファイルそのものか画像の URL が渡される。
// ファイルならファイル選択欄に入れ、URL ならサーバーがダウンロードして登録する。
function setImageFile(file) {
  const dt = new DataTransfer();
  dt.items.add(file);
  form.image.files = dt.files;
  form.image.dispatchEvent(new Event("change"));
}

function droppedImageUrl(dt) {
  const uriList = (dt.getData("text/uri-list") || "").split(/\r?\n/)
    .map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
  const html = dt.getData("text/html");
  // ページ内の画像をドラッグした場合は、HTML の <img src> が画像本体の URL
  const imgSrc = html ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.src : "";
  const plain = (dt.getData("text/plain") || "").trim();
  return [imgSrc, ...uriList, plain].find((u) => /^(https?:|data:image\/)/i.test(u || "")) || "";
}

async function handleImageDrop(dt) {
  const status = $("#drop-status");
  const file = [...dt.files].find((f) => f.type.startsWith("image/"));
  if (file) {
    setImageFile(file);
    status.textContent = "ドロップした画像を設定しました";
    status.hidden = false;
    return;
  }
  const url = droppedImageUrl(dt);
  // 画像データが URL に埋め込まれている場合や、このサイト内の画像はブラウザで直接読み込む
  if (url.startsWith("data:") || (url && new URL(url).origin === location.origin)) {
    const blob = await (await fetch(url)).blob();
    setImageFile(new File([blob], "dropped", { type: blob.type }));
    status.textContent = "ドロップした画像を設定しました";
    status.hidden = false;
    return;
  }
  if (url) {
    form.image.value = "";
    form.image_url.value = url;
    const preview = $("#preview");
    preview.src = url;
    preview.hidden = false;
    status.textContent = "ドロップした画像を設定しました（保存時にダウンロードします）";
    status.hidden = false;
    return;
  }
  $("#form-error").textContent = "ドロップされたものを画像として読み込めませんでした";
  $("#form-error").hidden = false;
}

// 追加・編集画面のどこに落としても受け付ける（画面外に落としてもページが移動しないようにする）
const imageField = $(".image-field");
for (const type of ["dragenter", "dragover"]) {
  document.addEventListener(type, (e) => {
    e.preventDefault();
    if (dlg.open) imageField.classList.add("dragover");
  });
}
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) imageField.classList.remove("dragover");
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  imageField.classList.remove("dragover");
  if (dlg.open) handleImageDrop(e.dataTransfer);
});

// 終了日が入っていて過去日なら、発売状況を「終了」に寄せる
// 登録済みの事業者名が入力されたら、その事業者の対応時間・住所を反映する。
// 同じ名前が複数の県にある場合は、選択中の県のものを優先し、新しく登録されたものから値を採る。
let autoFilled = null;  // 自動で反映した値（手で直されていなければ、名前の変更時に取り消す）

function fillOperatorInfo() {
  const name = form.operator.value.trim();
  const hint = $("#operator-hint");
  const matches = items.filter((it) => it.operator === name && it.id !== editingId);
  if (!name || !matches.length) {
    if (autoFilled &&
        form.operator_hours.value === autoFilled.hours &&
        form.operator_address.value === autoFilled.address) {
      form.operator_hours.value = autoFilled.prevHours;
      form.operator_address.value = autoFilled.prevAddress;
    }
    autoFilled = null;
    hint.hidden = true;
    return;
  }
  const prev = autoFilled || {
    prevHours: form.operator_hours.value, prevAddress: form.operator_address.value,
  };
  const samePref = matches.filter((it) => it.prefecture === form.prefecture.value);
  const source = (samePref.length ? samePref : matches).sort((a, b) => b.id - a.id);
  const pick = (key) => (source.find((it) => it[key]) || {})[key] || "";
  form.operator_hours.value = pick("operator_hours");
  form.operator_address.value = pick("operator_address");
  autoFilled = {
    hours: form.operator_hours.value, address: form.operator_address.value,
    prevHours: prev.prevHours, prevAddress: prev.prevAddress,
  };
  hint.textContent = "登録済みの事業者のため、対応時間と住所を反映しました";
  hint.hidden = false;
}
form.prefecture.addEventListener("change", updateFormLists);
form.musume_name.addEventListener("input", updateFormLists);
form.musume_name.addEventListener("change", updateFormLists);
form.operator.addEventListener("input", fillOperatorInfo);
form.operator.addEventListener("change", fillOperatorInfo);

// 登録済みの事業者の対応時間・住所を書き換えるときは、ほかの御泉印にも反映されることを知らせる
function updateMasterHint() {
  const hint = $("#master-hint");
  const pref = form.prefecture.value;
  const name = form.operator.value.trim();
  const others = items.filter((it) => it.prefecture === pref && it.operator === name && it.id !== editingId);
  const master = others[0];
  const changed = master && (form.operator_hours.value.trim() !== (master.operator_hours || "") ||
                             form.operator_address.value.trim() !== (master.operator_address || ""));
  hint.textContent = changed
    ? `対応時間・住所の変更は、同じ事業者の御泉印 ${others.length} 件にも反映されます`
    : "";
  hint.hidden = !changed;
}
for (const el of [form.prefecture, form.operator, form.operator_hours, form.operator_address]) {
  el.addEventListener("input", updateMasterHint);
  el.addEventListener("change", updateMasterHint);
}

form.end_date.addEventListener("change", () => {
  const today = todayStr();
  if (form.end_date.value && form.end_date.value < today) form.status.value = "終了";
});

$("#btn-cancel").addEventListener("click", () => dlg.close());

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  fd.set("picnic", form.picnic.checked ? "1" : "0");
  fd.set("sangaku", form.sangaku.checked ? "1" : "0");
  fd.set("remove_image", form.remove_image.checked ? "1" : "0");
  if (!form.image.files.length) fd.delete("image");
  if (!form.image_url.value) fd.delete("image_url");
  const btn = $("#btn-save");
  btn.disabled = true;
  try {
    const saved = editingId
      ? await apiWrite(`/api/items/${editingId}`, { method: "PUT", body: fd })
      : await apiWrite("/api/items", { method: "POST", body: fd });
    const idx = items.findIndex((it) => it.id === saved.id);
    if (idx >= 0) items[idx] = saved; else items.push(saved);
    // 事業者マスタの対応時間・住所・位置は、同じ事業者のほかの御泉印にも反映されている
    for (const it of items) {
      if (it.operator_id === saved.operator_id) {
        for (const k of ["operator_hours", "operator_address", "lat", "lng", "geo_source"]) it[k] = saved[k];
      }
    }
    dlg.close();
    render();
    location.hash = `item-${saved.id}`;
    highlightFromHash();
  } catch (err) {
    $("#form-error").textContent = err.message;
    $("#form-error").hidden = false;
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- 一覧の操作

// ---------------------------------------------------------------- 入手状況のチェック・出力・取り込み

function updateCollectedCount() {
  $("#collected-count").textContent = `入手済み ${collection.count(items)} / ${items.length}`;
}

tbody.addEventListener("change", (e) => {
  const id = e.target.dataset.collect;
  if (!id) return;
  collection.set(id, e.target.checked);
  e.target.closest("tr").classList.toggle("is-collected", e.target.checked);
  updateCollectedCount();
  // 「入手済み」「未入手」で絞り込んでいるときは、条件に合わなくなった行を消すため描き直す
  if (filters.collected) render();
});

// Excel 出力：ダウンロードした Excel の「入手」列に、このブラウザの取得状況（◯）を書き込んでから保存する。
// サーバー（公開サイトでは書き出し済みのファイル）は「入手」列に御泉印の ID を見えない書式で入れているので、
// それを目印に書き換える。書式は同じ行の「ピクニック部」のセル（枠線・中央揃え・終了行の灰色）に合わせる
$("#btn-excel").addEventListener("click", async (e) => {
  if (!window.JSZip) return;  // 部品が読み込めていなければ、取得状況なしの Excel をそのままダウンロードする
  e.preventDefault();
  const btn = $("#btn-excel");
  const label = btn.textContent;
  btn.textContent = "作成中…";
  try {
    const res = await fetch(btn.href);
    if (!res.ok) throw new Error(`Excel を取得できませんでした (${res.status})`);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const sheetPath = "xl/worksheets/sheet1.xml";
    const doc = new DOMParser().parseFromString(await zip.file(sheetPath).async("string"), "application/xml");
    const ns = doc.documentElement.namespaceURI;
    const colOf = (cell) => cell.getAttribute("r").replace(/\d+$/, "");
    const rows = [...doc.getElementsByTagNameNS(ns, "row")];
    const header = new Map([...rows[0].getElementsByTagNameNS(ns, "c")].map((c) => [c.textContent.trim(), colOf(c)]));
    const colCollected = header.get("入手");
    const colPicnic = header.get("ピクニック部");
    if (!colCollected) throw new Error("Excel に「入手」の列が見つかりませんでした");
    for (const row of rows.slice(1)) {
      const cells = [...row.getElementsByTagNameNS(ns, "c")];
      const cell = cells.find((c) => colOf(c) === colCollected);
      if (!cell) continue;
      const id = Number(cell.textContent);
      const style = cells.find((c) => colOf(c) === colPicnic)?.getAttribute("s") || cell.getAttribute("s");
      const fresh = doc.createElementNS(ns, "c");
      fresh.setAttribute("r", cell.getAttribute("r"));
      if (style) fresh.setAttribute("s", style);
      if (collection.has(id)) {
        fresh.setAttribute("t", "inlineStr");
        const is = doc.createElementNS(ns, "is");
        const t = doc.createElementNS(ns, "t");
        t.textContent = "◯";
        is.appendChild(t);
        fresh.appendChild(is);
      }
      row.replaceChild(fresh, cell);
    }
    zip.file(sheetPath, new XMLSerializer().serializeToString(doc));
    const blob = await zip.generateAsync({
      type: "blob", compression: "DEFLATE",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `御泉印リスト_${todayStr().replace(/-/g, "")}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (err) {
    alert(`Excel の作成に失敗しました：${err.message}`);
  } finally {
    btn.textContent = label;
  }
});

$("#btn-collection-export").addEventListener("click", () => {
  const n = collection.exportFile(items);
  if (!n) alert("入手済みの御泉印がまだありません（空の記録として出力しました）");
});

$("#btn-collection-import").addEventListener("click", () => $("#collection-file").click());
$("#collection-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";  // 同じファイルをもう一度選んでも読み込めるようにする
  if (!file) return;
  try {
    const { ids, unmatched } = collection.parseFile(await file.text(), items);
    const now = collection.count(items);
    if (!confirm(`ファイルの入手済み ${ids.size} 件で、今の記録（入手済み ${now} 件）を置き換えます。よろしいですか？`)) return;
    collection.replace(ids);
    render();
    alert(`取得状況を取り込みました（入手済み ${collection.count(items)} 件）` +
      (unmatched ? `
※ ${unmatched} 件は、今のリストに該当する御泉印が見つかりませんでした` : ""));
  } catch (err) {
    alert(`取り込めませんでした：${err instanceof SyntaxError ? "ファイルの形式が正しくありません" : err.message}`);
  }
});

tbody.addEventListener("click", async (e) => {
  const editId = e.target.dataset.edit;
  const deleteId = e.target.dataset.delete;
  if (editId) {
    openDialog(items.find((it) => it.id === Number(editId)));
  } else if (deleteId) {
    const it = items.find((x) => x.id === Number(deleteId));
    if (!confirm(`「${it.musume_name} ${it.version}」（${it.operator}）を削除しますか？`)) return;
    try {
      await apiWrite(`/api/items/${it.id}`, { method: "DELETE" });
      items = items.filter((x) => x.id !== it.id);
      render();
    } catch (err) {
      alert(err.message);
    }
  }
});

$("#btn-add").addEventListener("click", () => openDialog());


// 書影の一括書き出し（管理用）：サーバーで JPG に変換して ZIP にまとめ、ダウンロードする
$("#btn-export-images").addEventListener("click", async () => {
  const btn = $("#btn-export-images");
  btn.disabled = true;
  btn.textContent = "書き出し中…";
  try {
    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      const pw = sessionStorage.getItem("adminPassword");
      res = await fetch("/api/export-images.zip", { headers: pw ? { "X-Admin-Password": pw } : {} });
      if (res.status !== 401) break;
      const input = prompt("管理者パスワードを入力してください");
      if (input === null) return;
      sessionStorage.setItem("adminPassword", input);
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `書き出しに失敗しました (${res.status})`);
    }
    // サーバーが付けたファイル名（例：御泉印書影_20261022.zip）で保存する
    const disposition = res.headers.get("Content-Disposition") || "";
    const m = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = m ? decodeURIComponent(m[1]) : "御泉印書影.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "書影書き出し";
  }
});

$("#btn-publish").addEventListener("click", async () => {
  if (!confirm("現在のリストを公開サイト（GitHub Pages）に反映しますか？")) return;
  const btn = $("#btn-publish");
  btn.disabled = true;
  btn.textContent = "公開中…";
  try {
    const { message, updated } = await apiWrite("/api/publish", { method: "POST" });
    showUpdated(updated);
    alert(message);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "公開";
  }
});
$("#q").addEventListener("input", render);
window.addEventListener("hashchange", highlightFromHash);

(async () => {
  initSelects();
  try {
    items = await fetchItems();
  } catch (err) {
    alert(err.message);
  }
  render();
  highlightFromHash();
})();
