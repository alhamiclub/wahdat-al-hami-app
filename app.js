// ==========================================
// 1. إعدادات الاتصال بـ Supabase (مربوطة بمشروعك)
// ==========================================
const SUPABASE_URL = 'https://leywjxyfcjanjtihljyz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_dZpmwGsq0SBZ71aGiPYKuQ_iYY42WKH';
const PRESIDENT_EMAIL = 'elementsampang22@gmail.com';
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

window.addEventListener('error', (e) => {
    const errorEl = document.getElementById('login-error');
    if (errorEl && !document.getElementById('login-screen')?.classList.contains('hidden')) {
        errorEl.textContent = 'خطأ في تشغيل السكربت: ' + e.message;
        errorEl.classList.remove('hidden');
    }
});

window.addEventListener('unhandledrejection', (e) => {
    const errorEl = document.getElementById('login-error');
    if (errorEl && !document.getElementById('login-screen')?.classList.contains('hidden')) {
        const msg = e.reason?.message || String(e.reason || 'خطأ غير متوقع');
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
    }
});

// ==========================================
// 2. قاعدة البيانات المحلية في الهاتف (Dexie / IndexedDB)
// ==========================================
const localDB = new Dexie('WahdatAlHamiDB');
localDB.version(1).stores({
    archives: '++local_id, id, ref_number, title, archive_type, section_name, sync_status',
    finances: '++local_id, id, transaction_type, sync_status',
    events: '++local_id, id, title, sync_status',
    sync_queue: '++queue_id, table_name, action, payload, file_blob, file_name'
});
localDB.version(2).stores({
    archives: '++local_id, id, ref_number, title, archive_type, section_name, sync_status',
    finances: '++local_id, id, transaction_type, sync_status',
    events: '++local_id, id, title, sync_status',
    archive_sections: '++id, &name',
    sync_queue: '++queue_id, table_name, action, payload, file_blob, file_name'
});

let currentUser = null;
let currentMemberProfile = null;
let selectedFileBlob = null;
let selectedFileName = '';
let selectedSourceType = 'إلكتروني';
let selectedArchiveYear = 'all';
let isSyncRunning = false;
let isLoginSubmitting = false;
let editingArchiveLocalId = null;
let batchSelectedFiles = [];

// ==========================================
// 3. إدارة الدخول والصلاحيات (11 عضواً)
// ==========================================
async function handleLogin(ev) {
    if (ev && typeof ev.preventDefault === 'function') {
        ev.preventDefault();
    }
    if (isLoginSubmitting) return;

    const emailInput = document.getElementById('login-email');
    const passwordInput = document.getElementById('login-password');
    const errorEl = document.getElementById('login-error');
    const btn = document.getElementById('login-submit-btn');

    const email = (emailInput?.value || '').trim();
    const password = passwordInput?.value || '';

    if (!email || !password) {
        if (errorEl) {
            errorEl.textContent = 'يرجى إدخال البريد الإلكتروني وكلمة المرور';
            errorEl.classList.remove('hidden');
        }
        return;
    }

    if (!navigator.onLine) {
        if (errorEl) {
            errorEl.textContent = 'لا يوجد اتصال بالإنترنت لتسجيل الدخول لأول مرة';
            errorEl.classList.remove('hidden');
        }
        return;
    }

    isLoginSubmitting = true;
    const originalBtnText = btn ? btn.textContent : 'دخول إلى النظام';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'جاري التحقق...';
    }
    if (errorEl) errorEl.classList.add('hidden');

    try {
        let { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

        if (error && email.toLowerCase() === PRESIDENT_EMAIL.toLowerCase()) {
            const signUpRes = await supabaseClient.auth.signUp({ email, password });
            if (!signUpRes.error && signUpRes.data?.user) {
                data = signUpRes.data;
                error = null;
            }
        }

        if (error || !data?.user) {
            if (errorEl) {
                errorEl.textContent = error?.message || 'تعذر تسجيل الدخول، تأكد من الاتصال بالإنترنت وصحة البيانات';
                errorEl.classList.remove('hidden');
            }
            return;
        }

        await initializeSession(data.user);
    } catch (err) {
        if (errorEl) {
            errorEl.textContent = 'تعذر الاتصال بالخادم: ' + (err?.message || 'تحقق من الشبكة');
            errorEl.classList.remove('hidden');
        }
    } finally {
        isLoginSubmitting = false;
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalBtnText;
        }
    }
}

window.handleLogin = handleLogin;

function bindLoginButtonEvents() {
    const btn = document.getElementById('login-submit-btn');
    if (!btn || btn.dataset.boundLogin === 'true') return;
    btn.dataset.boundLogin = 'true';

    const trigger = (e) => {
        if (e && e.type === 'touchend') {
            e.preventDefault();
        }
        handleLogin(e);
    };

    btn.addEventListener('click', trigger);
    btn.addEventListener('touchend', trigger, { passive: false });
}

async function handleLogout() {
    await supabaseClient.auth.signOut();
    localStorage.removeItem('member_profile');
    location.reload();
}

async function initializeSession(user) {
    currentUser = user;
    document.getElementById('login-screen').classList.add('hidden');

    let { data: profile } = await supabaseClient
        .from('board_members')
        .select('*')
        .eq('id', user.id)
        .single();

    if (!profile && user.email?.toLowerCase() === PRESIDENT_EMAIL.toLowerCase()) {
        const adminRecord = {
            id: user.id,
            full_name: 'رئيس نادي وحدة الحامي الرياضي',
            role_title: 'رئيس النادي',
            is_admin: true,
            permissions: {
                can_view_archive: true,
                can_add_archive: true,
                can_delete_archive: true,
                can_manage_finance: true,
                can_manage_events: true
            }
        };
        const { data: inserted } = await supabaseClient.from('board_members').upsert([adminRecord]).select().single();
        profile = inserted || adminRecord;
    }

    if (profile) {
        currentMemberProfile = profile;
        localStorage.setItem('member_profile', JSON.stringify(profile));
        applyPermissionsUI(profile);
    } else {
        const cached = localStorage.getItem('member_profile');
        if (cached) {
            currentMemberProfile = JSON.parse(cached);
            applyPermissionsUI(currentMemberProfile);
        }
    }

    await populateArchiveSectionsUI();
    await syncNow();
    await refreshAllViews();
}

function applyPermissionsUI(profile) {
    document.getElementById('user-role-badge').textContent = `${profile.full_name} (${profile.role_title})`;
    const perms = profile.permissions || {};

    if (profile.is_admin) {
        document.getElementById('nav-admin-btn').classList.remove('hidden');
        loadBoardMembersForAdmin();
    }

    if (!profile.is_admin && !perms.can_add_archive) {
        document.querySelectorAll('.perm-add-archive').forEach(el => el.classList.add('hidden'));
    }
    if (!profile.is_admin && !perms.can_manage_finance) {
        document.querySelectorAll('.perm-finance').forEach(el => el.classList.add('hidden'));
    }
    if (!profile.is_admin && !perms.can_manage_events) {
        document.querySelectorAll('.perm-events').forEach(el => el.classList.add('hidden'));
    }
}

// ==========================================
// 4. أقسام الأرشيف والسنوات والمعاينة والمسح الضوئي والرفع المتعدد
// ==========================================
async function ensureDefaultSections() {
    if (!localDB.archive_sections) return;
    const count = await localDB.archive_sections.count();
    if (count === 0) {
        await localDB.archive_sections.bulkAdd([
            { name: 'مراسلات رسمية' },
            { name: 'قرارات إدارية' },
            { name: 'محاضر اجتماعات' },
            { name: 'عقود واتفاقيات' },
            { name: 'بطولات ومشاركات' },
            { name: 'تقارير مالية وإدارية' }
        ]);
    }
}

function openSectionModal() {
    const input = document.getElementById('new-section-name');
    if (input) input.value = '';
    openModal('section-modal');
}

async function saveArchiveSection() {
    const input = document.getElementById('new-section-name');
    const name = (input?.value || '').trim();
    if (!name) return alert('يرجى كتابة اسم القسم');

    const existing = await localDB.archive_sections.where('name').equals(name).first();
    if (!existing) {
        await localDB.archive_sections.add({ name });
    }

    closeModal('section-modal');
    await populateArchiveSectionsUI();
    const secSelect = document.getElementById('arc-section');
    if (secSelect) secSelect.value = name;
    await renderArchives();
}

async function populateArchiveSectionsUI() {
    await ensureDefaultSections();
    const sections = await localDB.archive_sections.toArray();
    const archives = await localDB.archives.toArray();
    const recordSections = archives.map(a => a.section_name).filter(Boolean);
    const uniqueNames = [...new Set([...sections.map(s => s.name).filter(Boolean), ...recordSections])];

    const filterSelect = document.getElementById('archive-section-filter');
    if (filterSelect) {
        const currentVal = filterSelect.value || 'all';
        filterSelect.innerHTML = `<option value="all">كل الأقسام</option>` +
            uniqueNames.map(n => `<option value="${n}">${n}</option>`).join('');
        filterSelect.value = uniqueNames.includes(currentVal) ? currentVal : 'all';
    }

    const modalSelect = document.getElementById('arc-section');
    if (modalSelect) {
        const currentModalVal = modalSelect.value;
        modalSelect.innerHTML = uniqueNames.map(n => `<option value="${n}">${n}</option>`).join('');
        if (currentModalVal && uniqueNames.includes(currentModalVal)) {
            modalSelect.value = currentModalVal;
        }
    }
}

function getRecordYear(record) {
    const rawDate = record?.document_date || '';
    const match = String(rawDate).match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : String(new Date().getFullYear());
}

function renderArchiveYearsBar(archives) {
    const bar = document.getElementById('archive-years-bar');
    if (!bar) return;

    const currentYear = String(new Date().getFullYear());
    const yearsSet = new Set([currentYear]);
    (archives || []).forEach(a => yearsSet.add(getRecordYear(a)));

    const sortedYears = [...yearsSet].sort((a, b) => Number(b) - Number(a));
    if (selectedArchiveYear !== 'all' && !sortedYears.includes(selectedArchiveYear)) {
        selectedArchiveYear = 'all';
    }

    bar.innerHTML = ['all', ...sortedYears].map(yr => {
        const active = selectedArchiveYear === yr;
        const label = yr === 'all' ? 'كل السنوات' : `سنة ${yr}`;
        return `
            <button type="button" onclick="selectArchiveYear('${yr}')"
                class="px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition ${
                    active ? 'bg-blue-800 text-white shadow' : 'bg-white text-gray-700 border'
                }">
                ${label}
            </button>
        `;
    }).join('');
}

function selectArchiveYear(year) {
    selectedArchiveYear = year;
    renderArchives();
}

function resetArchiveFormState() {
    editingArchiveLocalId = null;
    batchSelectedFiles = [];
    selectedFileBlob = null;
    selectedFileName = '';
    selectedSourceType = 'إلكتروني';

    const refEl = document.getElementById('arc-ref');
    const titleEl = document.getElementById('arc-title');
    const entityEl = document.getElementById('arc-entity');
    const camEl = document.getElementById('camera-input');
    const fileEl = document.getElementById('file-input');
    const batchEl = document.getElementById('batch-files-input');
    const previewBox = document.getElementById('scan-preview-container');
    const fileDisp = document.getElementById('file-name-display');
    const batchBox = document.getElementById('batch-files-preview');
    const saveBtn = document.getElementById('save-archive-btn');
    const modalTitle = document.querySelector('#archive-modal h3');

    if (refEl) refEl.value = '';
    if (titleEl) {
        titleEl.value = '';
        titleEl.placeholder = 'عنوان أو ملخص الرسالة';
    }
    if (entityEl) entityEl.value = '';
    if (camEl) camEl.value = '';
    if (fileEl) fileEl.value = '';
    if (batchEl) batchEl.value = '';
    if (previewBox) previewBox.classList.add('hidden');
    if (fileDisp) fileDisp.textContent = '';
    if (batchBox) {
        batchBox.innerHTML = '';
        batchBox.classList.add('hidden');
    }
    if (saveBtn) saveBtn.textContent = 'حفظ في الأرشيف (يعمل أوفلاين)';
    if (modalTitle) modalTitle.textContent = 'أرشفة مراسلة جديدة';
}

async function openScannerModal() {
    await populateArchiveSectionsUI();
    resetArchiveFormState();
    document.getElementById('arc-date').valueAsDate = new Date();
    openModal('archive-modal');
}

function processScannedImage(event) {
    const file = event.target.files[0];
    if (!file) return;

    batchSelectedFiles = [];
    const batchBox = document.getElementById('batch-files-preview');
    if (batchBox) {
        batchBox.innerHTML = '';
        batchBox.classList.add('hidden');
    }

    selectedSourceType = 'ورقي ممسوح ضوئياً';
    const reader = new FileReader();
    reader.onload = function(e) {
        const img = new Image();
        img.onload = function() {
            const canvas = document.createElement('canvas');
            const maxWidth = 1200;
            const scale = Math.min(1, maxWidth / img.width);
            canvas.width = img.width * scale;
            canvas.height = img.height * scale;

            const ctx = canvas.getContext('2d');
            ctx.filter = 'contrast(1.35) brightness(1.05)';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            canvas.toBlob((blob) => {
                selectedFileBlob = blob;
                selectedFileName = `scan_${Date.now()}.jpg`;
                document.getElementById('scan-preview').src = URL.createObjectURL(blob);
                document.getElementById('scan-preview-container').classList.remove('hidden');
                document.getElementById('file-name-display').textContent = '';
            }, 'image/jpeg', 0.8);
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function sanitizeStorageFileName(rawName) {
    const clean = (rawName || 'document.bin')
        .replace(/[^\w.\-]/g, '_')
        .replace(/_+/g, '_');
    return `${Date.now()}_${clean}`;
}

function processElectronicFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    batchSelectedFiles = [];
    const batchBox = document.getElementById('batch-files-preview');
    if (batchBox) {
        batchBox.innerHTML = '';
        batchBox.classList.add('hidden');
    }

    selectedSourceType = 'إلكتروني';
    selectedFileBlob = file;
    selectedFileName = sanitizeStorageFileName(file.name);
    document.getElementById('scan-preview-container').classList.add('hidden');
    document.getElementById('file-name-display').textContent = `الملف المرفق: ${file.name}`;
}

function processBatchFiles(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;

    editingArchiveLocalId = null;
    selectedFileBlob = null;
    selectedFileName = '';
    selectedSourceType = 'إلكتروني (دفعة)';
    batchSelectedFiles = files;

    document.getElementById('scan-preview-container').classList.add('hidden');
    document.getElementById('file-name-display').textContent = `تم اختيار (${files.length}) ملفات للرفع دفعة واحدة`;

    const batchBox = document.getElementById('batch-files-preview');
    if (batchBox) {
        batchBox.innerHTML = files.map((f, idx) =>
            `<div class="truncate">${idx + 1}. ${f.name}</div>`
        ).join('');
        batchBox.classList.remove('hidden');
    }

    const titleEl = document.getElementById('arc-title');
    if (titleEl && !titleEl.value.trim()) {
        titleEl.placeholder = 'اختياري: يُستخدم اسم كل ملف كعنوان تلقائياً إذا ترك فارغاً';
    }

    const saveBtn = document.getElementById('save-archive-btn');
    if (saveBtn) saveBtn.textContent = `حفظ (${files.length}) ملفات في الأرشيف`;
}

async function openEditArchiveModal(localId) {
    const doc = await localDB.archives.get(Number(localId));
    if (!doc) return alert('تعذر العثور على المراسلة المطلوبة');

    await populateArchiveSectionsUI();
    resetArchiveFormState();

    editingArchiveLocalId = doc.local_id;
    document.getElementById('arc-type').value = doc.archive_type || 'وارد';
    document.getElementById('arc-ref').value = doc.ref_number || '';
    document.getElementById('arc-date').value = doc.document_date || new Date().toISOString().slice(0, 10);
    document.getElementById('arc-title').value = doc.title || '';
    document.getElementById('arc-entity').value = doc.sender_or_recipient || '';

    const secSelect = document.getElementById('arc-section');
    if (secSelect) {
        const secName = doc.section_name || 'مراسلات رسمية';
        if (![...secSelect.options].some(o => o.value === secName)) {
            const opt = document.createElement('option');
            opt.value = secName;
            opt.textContent = secName;
            secSelect.appendChild(opt);
        }
        secSelect.value = secName;
    }

    if (doc.file_name || doc.file_url) {
        document.getElementById('file-name-display').textContent = 'يوجد مرفق محفوظ مسبقاً (يمكنك استبداله بإرفاق ملف جديد)';
    }

    const modalTitle = document.querySelector('#archive-modal h3');
    const saveBtn = document.getElementById('save-archive-btn');
    if (modalTitle) modalTitle.textContent = 'تعديل بيانات المراسلة';
    if (saveBtn) saveBtn.textContent = 'حفظ التعديلات';

    openModal('archive-modal');
}

async function deleteArchiveItem(localId) {
    const perms = currentMemberProfile?.permissions || {};
    if (!currentMemberProfile?.is_admin && !perms.can_delete_archive) {
        return alert('ليس لديك صلاحية حذف المراسلات.');
    }

    const doc = await localDB.archives.get(Number(localId));
    if (!doc) return;

    const ok = confirm(`هل أنت متأكد من حذف المراسلة: "${doc.title}"؟`);
    if (!ok) return;

    try {
        await localDB.archives.delete(Number(localId));

        const queuedItems = await localDB.sync_queue.toArray();
        for (const q of queuedItems) {
            if (q.table_name === 'archives' && Number(q.local_id) === Number(localId)) {
                await localDB.sync_queue.delete(q.queue_id);
            }
        }

        if (navigator.onLine && doc.id) {
            const { error } = await supabaseClient.from('archives').delete().eq('id', doc.id);
            if (error) {
                alert('تم الحذف محلياً، ولكن تعذر الحذف من السحابة: ' + error.message);
            }
        }

        await refreshAllViews();
        await updatePendingBadge();
    } catch (err) {
        alert('تعذر حذف المراسلة: ' + err.message);
    }
}

function closeDocViewer() {
    const modal = document.getElementById('doc-viewer-modal');
    const body = document.getElementById('doc-viewer-body');
    if (body) body.innerHTML = '';
    if (modal) modal.classList.add('hidden');
}

async function openArchiveDocument(localId, encodedUrl = '') {
    try {
        let doc = null;
        if (localId !== undefined && localId !== null && localId !== '') {
            doc = await localDB.archives.get(Number(localId));
        }

        const decodedUrl = encodedUrl ? decodeURIComponent(encodedUrl) : '';
        const targetUrl = doc?.file_url || doc?.local_preview || decodedUrl;

        if (!targetUrl) {
            alert('عذراً، لا يوجد رابط ملف مرفق لهذه الوثيقة أو لم يكتمل رفعه إلى التخزين السحابي.');
            return;
        }

        const modal = document.getElementById('doc-viewer-modal');
        const body = document.getElementById('doc-viewer-body');
        const titleEl = document.getElementById('doc-viewer-title');
        const extLink = document.getElementById('doc-viewer-external');
        const dlLink = document.getElementById('doc-viewer-download');

        if (!modal || !body) {
            const win = window.open(targetUrl, '_blank', 'noopener,noreferrer');
            if (!win) window.location.href = targetUrl;
            return;
        }

        if (titleEl) titleEl.textContent = doc?.title ? `معاينة: ${doc.title}` : 'معاينة الوثيقة';
        if (extLink) extLink.href = targetUrl;
        if (dlLink) dlLink.href = targetUrl;

        const cleanUrlNoQuery = targetUrl.split('?')[0].toLowerCase();
        const isPdf = cleanUrlNoQuery.endsWith('.pdf') || (doc?.file_name || '').toLowerCase().endsWith('.pdf');
        const isImage =
            !isPdf &&
            (targetUrl.startsWith('blob:') ||
                /\.(jpg|jpeg|png|webp|gif)$/i.test(cleanUrlNoQuery) ||
                (doc?.source_type || '').includes('ورقي'));

        modal.classList.remove('hidden');

        if (isImage) {
            body.innerHTML = `
                <img src="${targetUrl}" alt="${doc?.title || 'وثيقة'}" class="max-w-full max-h-[70vh] object-contain rounded-lg shadow bg-white" />
            `;
            return;
        }

        if (isPdf && window.pdfjsLib) {
            body.innerHTML = `<p class="text-xs text-gray-600 font-bold py-6">جاري تحميل صفحات ملف PDF وعرضها...</p>`;
            window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

            const loadingTask = window.pdfjsLib.getDocument(targetUrl);
            const pdf = await loadingTask.promise;

            const pagesContainer = document.createElement('div');
            pagesContainer.className = 'w-full flex flex-col items-center gap-3';
            body.innerHTML = '';
            body.appendChild(pagesContainer);

            const maxPagesToRender = Math.min(pdf.numPages, 15);
            for (let pageNum = 1; pageNum <= maxPagesToRender; pageNum++) {
                const page = await pdf.getPage(pageNum);
                const containerWidth = Math.max((body.clientWidth || 340) - 16, 260);
                const unscaledViewport = page.getViewport({ scale: 1 });
                const scale = containerWidth / unscaledViewport.width;
                const viewport = page.getViewport({ scale });

                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                canvas.className = 'max-w-full rounded-lg shadow bg-white border';

                const ctx = canvas.getContext('2d');
                await page.render({ canvasContext: ctx, viewport }).promise;
                pagesContainer.appendChild(canvas);
            }
            return;
        }

        body.innerHTML = `
            <iframe src="${targetUrl}" class="w-full h-[70vh] rounded-lg border bg-white" title="معاينة الملف"></iframe>
        `;
    } catch (err) {
        alert('تعذر عرض الوثيقة داخل التطبيق: ' + err.message);
    }
}

// ==========================================
// 5. الحفظ المحلي (Offline) وطابور المزامنة
// ==========================================
async function saveArchiveItem() {
    const selectedDate = document.getElementById('arc-date').value || new Date().toISOString().slice(0, 10);
    const sectionName = document.getElementById('arc-section')?.value || 'مراسلات رسمية';
    const archiveType = document.getElementById('arc-type').value;
    const refNumber = (document.getElementById('arc-ref').value || '').trim() || 'بدون رقم';
    const baseTitle = (document.getElementById('arc-title').value || '').trim();
    const entityName = (document.getElementById('arc-entity').value || '').trim();

    if (editingArchiveLocalId !== null) {
        if (!baseTitle) return alert('يرجى كتابة موضوع المراسلة');
        const existingDoc = await localDB.archives.get(Number(editingArchiveLocalId));
        if (!existingDoc) return alert('السجل غير موجود');

        const updatedFields = {
            ref_number: refNumber,
            title: baseTitle,
            archive_type: archiveType,
            section_name: sectionName,
            sender_or_recipient: entityName,
            document_date: selectedDate,
            sync_status: navigator.onLine && existingDoc.id ? 'synced' : 'pending'
        };

        if (selectedFileBlob) {
            updatedFields.local_preview = URL.createObjectURL(selectedFileBlob);
            updatedFields.file_name = selectedFileName;
        }

        await localDB.archives.update(Number(editingArchiveLocalId), updatedFields);

        if (navigator.onLine && existingDoc.id) {
            let fileUrl = existingDoc.file_url || null;
            if (selectedFileBlob) {
                const safeName = sanitizeStorageFileName(selectedFileName || 'document');
                const filePath = `docs/${safeName}`;
                const { error: upErr } = await supabaseClient.storage
                    .from('club-documents')
                    .upload(filePath, selectedFileBlob, { upsert: true });
                if (!upErr) {
                    const { data: urlData } = supabaseClient.storage
                        .from('club-documents')
                        .getPublicUrl(filePath);
                    fileUrl = urlData?.publicUrl || fileUrl;
                }
            }

            const cloudUpdatePayload = {
                ref_number: refNumber,
                title: baseTitle,
                archive_type: archiveType,
                section_name: sectionName,
                sender_or_recipient: entityName,
                document_date: selectedDate,
                ...(fileUrl ? { file_url: fileUrl } : {})
            };

            const { error: dbErr } = await supabaseClient
                .from('archives')
                .update(cloudUpdatePayload)
                .eq('id', existingDoc.id);

            if (dbErr) {
                await localDB.archives.update(Number(editingArchiveLocalId), { sync_status: 'pending' });
                alert('تم حفظ التعديل محلياً، وسيتم رفعه عند توفر الاتصال: ' + dbErr.message);
            } else if (fileUrl) {
                await localDB.archives.update(Number(editingArchiveLocalId), { file_url: fileUrl });
            }
        } else {
            await localDB.sync_queue.add({
                table_name: 'archives',
                local_id: Number(editingArchiveLocalId),
                payload: {
                    ...existingDoc,
                    ...updatedFields,
                    id: existingDoc.id,
                    local_preview: undefined
                },
                file_blob: selectedFileBlob,
                file_name: selectedFileName
            });
        }

        closeModal('archive-modal');
        resetArchiveFormState();
        await refreshAllViews();
        await updatePendingBadge();
        return;
    }

    if (batchSelectedFiles.length > 0) {
        for (let i = 0; i < batchSelectedFiles.length; i++) {
            const file = batchSelectedFiles[i];
            const cleanFileTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
            const itemTitle = batchSelectedFiles.length === 1 && baseTitle
                ? baseTitle
                : (baseTitle ? `${baseTitle} (${i + 1}) - ${cleanFileTitle}` : (cleanFileTitle || `وثيقة ${i + 1}`));

            const safeFileName = sanitizeStorageFileName(file.name);
            const record = {
                ref_number: batchSelectedFiles.length > 1 && refNumber !== 'بدون رقم' ? `${refNumber}/${i + 1}` : refNumber,
                title: itemTitle,
                archive_type: archiveType,
                section_name: sectionName,
                source_type: 'إلكتروني (دفعة)',
                sender_or_recipient: entityName,
                document_date: selectedDate,
                file_name: safeFileName,
                created_by: currentUser?.id,
                sync_status: 'pending',
                local_preview: URL.createObjectURL(file)
            };

            const localId = await localDB.archives.add(record);
            await localDB.sync_queue.add({
                table_name: 'archives',
                local_id: localId,
                payload: { ...record, local_preview: undefined },
                file_blob: file,
                file_name: safeFileName
            });
        }

        closeModal('archive-modal');
        resetArchiveFormState();
        await refreshAllViews();
        await updatePendingBadge();
        if (navigator.onLine) syncNow();
        return;
    }

    if (!baseTitle) return alert('يرجى كتابة موضوع المراسلة');

    const record = {
        ref_number: refNumber,
        title: baseTitle,
        archive_type: archiveType,
        section_name: sectionName,
        source_type: selectedSourceType,
        sender_or_recipient: entityName,
        document_date: selectedDate,
        file_name: selectedFileName || null,
        created_by: currentUser?.id,
        sync_status: 'pending',
        local_preview: selectedFileBlob ? URL.createObjectURL(selectedFileBlob) : null
    };

    const localId = await localDB.archives.add(record);
    await localDB.sync_queue.add({
        table_name: 'archives',
        local_id: localId,
        payload: { ...record, local_preview: undefined },
        file_blob: selectedFileBlob,
        file_name: selectedFileName
    });

    closeModal('archive-modal');
    resetArchiveFormState();
    await refreshAllViews();
    await updatePendingBadge();
    if (navigator.onLine) syncNow();
}

async function saveFinanceItem() {
    const record = {
        transaction_type: document.getElementById('fin-type').value,
        amount: parseFloat(document.getElementById('fin-amount').value || 0),
        person_or_entity: document.getElementById('fin-person').value,
        description: document.getElementById('fin-desc').value,
        transaction_date: new Date().toISOString().split('T')[0],
        recorded_by: currentUser?.id,
        sync_status: 'pending'
    };
    const localId = await localDB.finances.add(record);
    await localDB.sync_queue.add({ table_name: 'finances', local_id: localId, payload: record });
    closeModal('finance-modal');
    await refreshAllViews();
    await updatePendingBadge();
    if (navigator.onLine) syncNow();
}

async function saveEventItem() {
    const record = {
        title: document.getElementById('evt-title').value,
        event_type: document.getElementById('evt-type').value,
        location: document.getElementById('evt-location').value,
        event_date: document.getElementById('evt-date').value,
        supervisor_id: currentUser?.id,
        sync_status: 'pending'
    };
    const localId = await localDB.events.add(record);
    await localDB.sync_queue.add({ table_name: 'club_events', local_id: localId, payload: record });
    closeModal('event-modal');
    await refreshAllViews();
    await updatePendingBadge();
    if (navigator.onLine) syncNow();
}

// ==========================================
// 6. محرك المزامنة التلقائية والسحب من السحابة
// ==========================================
async function pullCloudData() {
    if (!navigator.onLine || !currentUser) return;

    try {
        const { data: cloudArchives, error: arcErr } = await supabaseClient
            .from('archives')
            .select('*')
            .order('id', { ascending: false });

        if (!arcErr && Array.isArray(cloudArchives)) {
            const pendingArcs = await localDB.archives.where('sync_status').equals('pending').toArray();
            await localDB.archives.clear();

            for (const row of cloudArchives) {
                await localDB.archives.add({
                    ...row,
                    section_name: row.section_name || 'مراسلات رسمية',
                    sync_status: 'synced',
                    local_preview: null
                });
            }
            for (const p of pendingArcs) {
                const { local_id, ...rest } = p;
                await localDB.archives.add(rest);
            }
        }

        const { data: cloudFinances, error: finErr } = await supabaseClient
            .from('finances')
            .select('*')
            .order('id', { ascending: false });

        if (!finErr && Array.isArray(cloudFinances)) {
            const pendingFin = await localDB.finances.where('sync_status').equals('pending').toArray();
            await localDB.finances.clear();

            for (const row of cloudFinances) {
                await localDB.finances.add({ ...row, sync_status: 'synced' });
            }
            for (const p of pendingFin) {
                const { local_id, ...rest } = p;
                await localDB.finances.add(rest);
            }
        }

        const { data: cloudEvents, error: evtErr } = await supabaseClient
            .from('club_events')
            .select('*')
            .order('id', { ascending: false });

        if (!evtErr && Array.isArray(cloudEvents)) {
            const pendingEvt = await localDB.events.where('sync_status').equals('pending').toArray();
            await localDB.events.clear();

            for (const row of cloudEvents) {
                await localDB.events.add({ ...row, sync_status: 'synced' });
            }
            for (const p of pendingEvt) {
                const { local_id, ...rest } = p;
                await localDB.events.add(rest);
            }
        }
    } catch (err) {
        console.error('تعذر سحب البيانات من السحابة:', err);
    }
}

async function syncNow() {
    if (!navigator.onLine) {
        updateConnectionUI(false);
        return;
    }
    if (isSyncRunning) return;

    isSyncRunning = true;
    updateConnectionUI(true);
    const syncTextEl = document.getElementById('sync-text');
    if (syncTextEl) syncTextEl.textContent = 'جاري المزامنة...';

    try {
        const queue = await localDB.sync_queue.toArray();
        for (const item of queue) {
            try {
                let fileUrl = item.payload?.file_url || null;

                if (item.file_blob) {
                    const safeName = sanitizeStorageFileName(item.file_name || 'document');
                    const filePath = `docs/${safeName}`;

                    const { error: uploadErr } = await supabaseClient.storage
                        .from('club-documents')
                        .upload(filePath, item.file_blob, { upsert: true });

                    if (uploadErr) {
                        alert('تعذر رفع الملف المرفق إلى التخزين السحابي: ' + uploadErr.message);
                    } else {
                        const { data: urlData } = supabaseClient.storage
                            .from('club-documents')
                            .getPublicUrl(filePath);
                        fileUrl = urlData?.publicUrl || null;
                    }
                }

                const cleanPayload = { ...item.payload, sync_status: 'synced' };
                delete cleanPayload.local_preview;
                delete cleanPayload.local_id;
                delete cleanPayload.file_name;
                if (fileUrl) cleanPayload.file_url = fileUrl;

                const { data: insertedRows, error } = await supabaseClient
                    .from(item.table_name)
                    .insert([cleanPayload])
                    .select();

                if (error) {
                    alert(`تعذر مزامنة السجل (${item.table_name}): ${error.message}`);
                } else {
                    if (item.table_name === 'archives' && item.local_id) {
                        await localDB.archives.update(item.local_id, {
                            sync_status: 'synced',
                            file_url: fileUrl || item.payload.file_url || null,
                            local_preview: null,
                            id: insertedRows?.[0]?.id || undefined
                        });
                    }
                    await localDB.sync_queue.delete(item.queue_id);
                }
            } catch (itemErr) {
                alert('خطأ أثناء مزامنة عنصر: ' + itemErr.message);
            }
        }

        await pullCloudData();
    } catch (err) {
        console.error('خطأ أثناء المزامنة:', err);
    } finally {
        isSyncRunning = false;
        await updatePendingBadge();
        await refreshAllViews();
        if (syncTextEl) {
            syncTextEl.textContent = navigator.onLine ? 'متصل ومحدّث' : 'وضع أوفلاين';
        }
    }
}

// ==========================================
// 7. النسخ الاحتياطي والاستعادة
// ==========================================
async function exportFullBackup() {
    try {
        const [archives, finances, events, sections, syncQueue] = await Promise.all([
            localDB.archives.toArray(),
            localDB.finances.toArray(),
            localDB.events.toArray(),
            localDB.archive_sections.toArray(),
            localDB.sync_queue.toArray()
        ]);

        const cleanQueue = syncQueue.map(({ file_blob, ...rest }) => rest);
        const cleanArchives = archives.map(({ local_preview, ...rest }) => rest);

        const backupData = {
            club: 'نادي وحدة الحامي الرياضي',
            exported_at: new Date().toISOString(),
            exported_by: currentMemberProfile?.full_name || currentUser?.email || 'Admin',
            data: {
                archives: cleanArchives,
                finances,
                events,
                archive_sections: sections,
                sync_queue: cleanQueue
            }
        };

        const jsonStr = JSON.stringify(backupData, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);

        const dateTag = new Date().toISOString().slice(0, 10);
        const a = document.createElement('a');
        a.href = url;
        a.download = `wahdat_alhami_backup_${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();

        setTimeout(() => URL.revokeObjectURL(url), 3000);
        alert('تم إنشاء وتنزيل ملف النسخة الاحتياطية بنجاح.');
    } catch (err) {
        alert('تعذر تصدير النسخة الاحتياطية: ' + err.message);
    }
}

async function restoreFullBackup(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const confirmed = confirm('سيتم استعادة السجلات من ملف النسخة الاحتياطية إلى قاعدة البيانات المحلية. هل تريد المتابعة؟');
    if (!confirmed) {
        event.target.value = '';
        return;
    }

    try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const payload = parsed?.data || parsed;

        if (!payload || (!Array.isArray(payload.archives) && !Array.isArray(payload.finances) && !Array.isArray(payload.events))) {
            throw new Error('صيغة ملف النسخة الاحتياطية غير صالحة أو ناقصة.');
        }

        if (Array.isArray(payload.archive_sections)) {
            await localDB.archive_sections.clear();
            for (const sec of payload.archive_sections) {
                if (sec?.name) {
                    await localDB.archive_sections.add({ name: sec.name });
                }
            }
        }

        if (Array.isArray(payload.archives)) {
            await localDB.archives.clear();
            for (const row of payload.archives) {
                const { local_id, ...rest } = row;
                await localDB.archives.add({
                    ...rest,
                    section_name: rest.section_name || 'مراسلات رسمية',
                    local_preview: null
                });
            }
        }

        if (Array.isArray(payload.finances)) {
            await localDB.finances.clear();
            for (const row of payload.finances) {
                const { local_id, ...rest } = row;
                await localDB.finances.add(rest);
            }
        }

        if (Array.isArray(payload.events)) {
            await localDB.events.clear();
            for (const row of payload.events) {
                const { local_id, ...rest } = row;
                await localDB.events.add(rest);
            }
        }

        if (Array.isArray(payload.sync_queue)) {
            await localDB.sync_queue.clear();
            for (const row of payload.sync_queue) {
                const { queue_id, ...rest } = row;
                await localDB.sync_queue.add(rest);
            }
        }

        await updatePendingBadge();
        await refreshAllViews();
        if (navigator.onLine) {
            await syncNow();
        }

        alert('تمت استعادة النسخة الاحتياطية بنجاح.');
    } catch (err) {
        alert('تعذر استعادة النسخة الاحتياطية: ' + err.message);
    } finally {
        event.target.value = '';
    }
}

// ==========================================
// 8. لوحة تحكم رئيس النادي (إضافة وإدارة صلاحيات الأعضاء الـ 11)
// ==========================================
async function loadBoardMembersForAdmin() {
    const { data: members } = await supabaseClient.from('board_members').select('*').order('created_at');
    const container = document.getElementById('members-list');
    if (!container) return;

    const addMemberFormHTML = `
        <div class="bg-blue-50 p-4 rounded-xl border border-blue-200 mb-4 space-y-2.5">
            <h4 class="font-bold text-sm text-blue-950 flex items-center gap-1.5">
                <i class="fa-solid fa-user-plus"></i> إضافة عضو مجلس إدارة / إداري جديد
            </h4>
            <div class="grid grid-cols-1 gap-2 text-xs">
                <input type="text" id="new-member-name" placeholder="الاسم الكامل للإداري" class="w-full p-2.5 rounded-lg border bg-white">
                <input type="text" id="new-member-role" placeholder="الصفة الإدارية (مثلاً: الأمين العام / المسؤول المالي)" class="w-full p-2.5 rounded-lg border bg-white">
                <input type="email" id="new-member-email" placeholder="البريد الإلكتروني للدخول" class="w-full p-2.5 rounded-lg border bg-white" dir="ltr">
                <input type="password" id="new-member-password" placeholder="كلمة المرور (6 أحرف أو أرقام على الأقل)" class="w-full p-2.5 rounded-lg border bg-white" dir="ltr">
            </div>
            <div class="grid grid-cols-2 gap-2 pt-1 text-xs text-gray-700">
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" id="perm-new-add-archive" checked> إضافة للأرشيف
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" id="perm-new-finance"> الإدارة المالية
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" id="perm-new-events"> إدارة الفعاليات
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" id="perm-new-del-archive"> حذف مراسلات
                </label>
            </div>
            <button type="button" id="btn-create-member" onclick="addNewBoardMember()" class="w-full bg-blue-800 hover:bg-blue-900 text-white font-bold py-2.5 rounded-lg text-xs transition">
                إنشاء حساب الإداري وحفظ الصلاحيات
            </button>
        </div>
    `;

    const membersHTML = (members || []).map(m => `
        <div class="bg-white p-3.5 rounded-xl shadow-sm border space-y-2">
            <div class="flex justify-between items-center">
                <div>
                    <h4 class="font-bold text-sm">${m.full_name}</h4>
                    <span class="text-xs text-blue-800 font-semibold">${m.role_title}</span>
                </div>
                ${m.is_admin ? '<span class="bg-red-100 text-red-800 text-[10px] px-2 py-0.5 rounded-full font-bold">رئيس النادي (Admin)</span>' : ''}
            </div>
            ${!m.is_admin ? `
            <div class="grid grid-cols-2 gap-2 pt-2 border-t text-xs">
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" ${m.permissions?.can_add_archive ? 'checked' : ''} onchange="updateMemberPerm('${m.id}', 'can_add_archive', this.checked)">
                    إضافة للأرشيف
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" ${m.permissions?.can_manage_finance ? 'checked' : ''} onchange="updateMemberPerm('${m.id}', 'can_manage_finance', this.checked)">
                    الإدارة المالية
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" ${m.permissions?.can_manage_events ? 'checked' : ''} onchange="updateMemberPerm('${m.id}', 'can_manage_events', this.checked)">
                    إدارة الفعاليات
                </label>
                <label class="flex items-center gap-1.5">
                    <input type="checkbox" ${m.permissions?.can_delete_archive ? 'checked' : ''} onchange="updateMemberPerm('${m.id}', 'can_delete_archive', this.checked)">
                    حذف مراسلات
                </label>
            </div>` : ''}
        </div>
    `).join('');

    container.innerHTML = addMemberFormHTML + membersHTML;
}

async function addNewBoardMember() {
    const fullName = document.getElementById('new-member-name').value.trim();
    const roleTitle = document.getElementById('new-member-role').value.trim();
    const email = document.getElementById('new-member-email').value.trim();
    const password = document.getElementById('new-member-password').value;
    const btn = document.getElementById('btn-create-member');

    if (!fullName || !roleTitle || !email || password.length < 6) {
        return alert('يرجى إدخال الاسم، الصفة الإدارية، البريد الإلكتروني، وكلمة مرور لا تقل عن 6 أحرف.');
    }

    btn.disabled = true;
    btn.textContent = 'جاري إنشاء الحساب...';

    try {
        const tempClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: { persistSession: false, autoRefreshToken: false }
        });

        const { data: signUpData, error: signUpError } = await tempClient.auth.signUp({
            email,
            password
        });

        if (signUpError || !signUpData?.user) {
            throw new Error(signUpError?.message || 'تعذر إنشاء حساب المصادقة');
        }

        const newMemberRecord = {
            id: signUpData.user.id,
            full_name: fullName,
            role_title: roleTitle,
            is_admin: false,
            permissions: {
                can_view_archive: true,
                can_add_archive: document.getElementById('perm-new-add-archive').checked,
                can_delete_archive: document.getElementById('perm-new-del-archive').checked,
                can_manage_finance: document.getElementById('perm-new-finance').checked,
                can_manage_events: document.getElementById('perm-new-events').checked
            }
        };

        const { error: dbError } = await supabaseClient
            .from('board_members')
            .insert([newMemberRecord]);

        if (dbError) {
            throw new Error('تم إنشاء الحساب ولكن تعذر حفظ بيانات العضو في الجدول: ' + dbError.message);
        }

        alert(`تمت إضافة (${fullName}) بنجاح! يمكنه الآن تسجيل الدخول ببريده الإلكتروني وكلمة المرور.`);
        await loadBoardMembersForAdmin();
    } catch (err) {
        alert('خطأ: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'إنشاء حساب الإداري وحفظ الصلاحيات';
    }
}

async function updateMemberPerm(memberId, permKey, value) {
    const { data: member } = await supabaseClient.from('board_members').select('permissions').eq('id', memberId).single();
    const updatedPerms = { ...(member.permissions || {}), [permKey]: value };
    await supabaseClient.from('board_members').update({ permissions: updatedPerms }).eq('id', memberId);
}

// ==========================================
// 9. توليد تقارير PDF الرسمية
// ==========================================
async function exportOfficialPDF(section) {
    const printArea = document.getElementById('official-print-area');
    const titleEl = document.getElementById('pdf-report-title');
    const dateEl = document.getElementById('pdf-report-date');
    const byEl = document.getElementById('pdf-generated-by');
    const summaryEl = document.getElementById('pdf-summary-cards');
    const headEl = document.getElementById('pdf-table-head');
    const bodyEl = document.getElementById('pdf-table-body');

    dateEl.textContent = `Date: ${new Date().toLocaleDateString('en-GB')}`;
    byEl.textContent = `By: ${currentMemberProfile?.full_name || 'Board Member'}`;

    if (section === 'archives') {
        const rows = await localDB.archives.toArray();
        titleEl.textContent = 'تقرير سجل المراسلات والأرشيف الإداري الرسمي';
        const incomingCount = rows.filter(r => r.archive_type === 'وارد').length;
        const outgoingCount = rows.filter(r => r.archive_type === 'صادر').length;

        summaryEl.innerHTML = `
            <div class="border p-2.5 rounded">إجمالي المراسلات: <b>${rows.length}</b></div>
            <div class="border p-2.5 rounded">الوارد: <b>${incomingCount}</b></div>
            <div class="border p-2.5 rounded">الصادر: <b>${outgoingCount}</b></div>
        `;
        headEl.innerHTML = `
            <tr>
                <th class="border p-2 text-right">الرقم الإشاري</th>
                <th class="border p-2 text-right">القسم / السنة</th>
                <th class="border p-2 text-right">النوع</th>
                <th class="border p-2 text-right">الموضوع</th>
                <th class="border p-2 text-right">الجهة / التاريخ</th>
            </tr>
        `;
        bodyEl.innerHTML = rows.map(r => `
            <tr>
                <td class="border p-2">${r.ref_number || '-'}</td>
                <td class="border p-2">${r.section_name || 'مراسلات رسمية'} (${getRecordYear(r)})</td>
                <td class="border p-2">${r.archive_type || '-'}</td>
                <td class="border p-2">${r.title || '-'}</td>
                <td class="border p-2">${r.sender_or_recipient || '-'} • ${r.document_date || '-'}</td>
            </tr>
        `).join('') || '<tr><td colspan="5" class="border p-3 text-center">لا توجد بيانات</td></tr>';
    }

    if (section === 'finances') {
        const rows = await localDB.finances.toArray();
        titleEl.textContent = 'كشف الحساب المالي الرسمي (الاشتراكات، الرسوم، والمصروفات)';
        let totalIncome = 0, totalExpense = 0;
        rows.forEach(r => {
            const amt = Number(r.amount) || 0;
            if ((r.transaction_type || '').startsWith('إيراد')) totalIncome += amt;
            else totalExpense += amt;
        });

        summaryEl.innerHTML = `
            <div class="border p-2.5 rounded">إجمالي الإيرادات: <b class="text-green-700">${totalIncome.toLocaleString()}</b></div>
            <div class="border p-2.5 rounded">إجمالي المصروفات: <b class="text-red-700">${totalExpense.toLocaleString()}</b></div>
            <div class="border p-2.5 rounded">الرصيد المتبقي: <b>${(totalIncome - totalExpense).toLocaleString()}</b></div>
        `;
        headEl.innerHTML = `
            <tr>
                <th class="border p-2 text-right">التاريخ</th>
                <th class="border p-2 text-right">نوع الحركة</th>
                <th class="border p-2 text-right">العضو / الجهة</th>
                <th class="border p-2 text-right">البيان</th>
                <th class="border p-2 text-right">المبلغ</th>
            </tr>
        `;
        bodyEl.innerHTML = rows.map(r => `
            <tr>
                <td class="border p-2">${r.transaction_date || '-'}</td>
                <td class="border p-2">${r.transaction_type || '-'}</td>
                <td class="border p-2">${r.person_or_entity || '-'}</td>
                <td class="border p-2">${r.description || '-'}</td>
                <td class="border p-2 font-bold">${Number(r.amount || 0).toLocaleString()}</td>
            </tr>
        `).join('') || '<tr><td colspan="5" class="border p-3 text-center">لا توجد قيود مالية</td></tr>';
    }

    printArea.classList.remove('hidden');
    window.print();
    printArea.classList.add('hidden');
}

// ==========================================
// 10. تحديث الواجهات والتنقل
// ==========================================
async function refreshAllViews() {
    await populateArchiveSectionsUI();

    const archives = await localDB.archives.toArray();
    const finances = await localDB.finances.toArray();
    const events = await localDB.events.toArray();

    document.getElementById('stat-archives').textContent = archives.length;

    let income = 0, expense = 0;
    finances.forEach(f => {
        const amt = Number(f.amount) || 0;
        if ((f.transaction_type || '').startsWith('إيراد')) income += amt;
        else expense += amt;
    });
    document.getElementById('stat-balance').textContent = (income - expense).toLocaleString();

    await renderArchives(archives);
    renderFinances(finances);
    renderEvents(events);
}

async function renderArchives(preloadedList = null) {
    const archives = preloadedList || await localDB.archives.toArray();
    renderArchiveYearsBar(archives);

    const search = (document.getElementById('archive-search')?.value || '').toLowerCase();
    const filter = document.getElementById('archive-filter')?.value || 'all';
    const sectionFilter = document.getElementById('archive-section-filter')?.value || 'all';

    const perms = currentMemberProfile?.permissions || {};
    const canDelete = Boolean(currentMemberProfile?.is_admin || perms.can_delete_archive);
    const canEdit = Boolean(currentMemberProfile?.is_admin || perms.can_add_archive);

    const filtered = archives.filter(a => {
        const matchSearch = (a.title || '').toLowerCase().includes(search) || (a.ref_number || '').toLowerCase().includes(search);
        const matchFilter = filter === 'all' || a.archive_type === filter;
        const matchYear = selectedArchiveYear === 'all' || getRecordYear(a) === selectedArchiveYear;
        const recordSection = a.section_name || 'مراسلات رسمية';
        const matchSection = sectionFilter === 'all' || recordSection === sectionFilter;
        return matchSearch && matchFilter && matchYear && matchSection;
    });

    document.getElementById('archive-list').innerHTML = filtered.map(a => {
        const hasDoc = Boolean(a.file_url || a.local_preview);
        const safeUrl = encodeURIComponent(a.file_url || a.local_preview || '');
        const localKey = a.local_id ?? '';
        const yr = getRecordYear(a);
        const sec = a.section_name || 'مراسلات رسمية';

        return `
        <div class="bg-white p-3.5 rounded-xl shadow-sm border-r-4 ${a.archive_type === 'وارد' ? 'border-blue-700' : 'border-red-600'}">
            <div class="flex justify-between items-start gap-2">
                <div class="flex flex-wrap gap-1">
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded bg-gray-100">${a.archive_type} | ${a.ref_number}</span>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-800">${sec}</span>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded bg-red-50 text-red-700">${yr}</span>
                </div>
                <span class="text-[10px] whitespace-nowrap ${a.sync_status === 'synced' ? 'text-green-600' : 'text-red-600 font-bold'}">
                    ${a.sync_status === 'synced' ? '✓ متزامن' : '⏳ بانتظار الإنترنت'}
                </span>
            </div>
            <h4 class="font-bold text-sm mt-1.5">${a.title}</h4>
            <p class="text-xs text-gray-500 mt-0.5">الجهة: ${a.sender_or_recipient || '-'} • ${a.document_date || ''}</p>
            <div class="mt-2.5 pt-2 border-t flex items-center justify-between gap-2 flex-wrap">
                <div>
                    ${hasDoc ? `
                        <button type="button" onclick="openArchiveDocument('${localKey}', '${safeUrl}')" class="text-xs text-blue-800 font-bold underline">
                            <i class="fa-solid fa-paperclip"></i> عرض الوثيقة (${a.source_type || 'مرفق'})
                        </button>` : '<span class="text-[11px] text-gray-400">بدون مرفق</span>'}
                </div>
                <div class="flex items-center gap-1.5">
                    ${canEdit && localKey !== '' ? `
                        <button type="button" onclick="openEditArchiveModal(${localKey})" class="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 hover:bg-blue-100 text-[11px] font-bold flex items-center gap-1">
                            <i class="fa-solid fa-pen"></i> تعديل
                        </button>` : ''}
                    ${canDelete && localKey !== '' ? `
                        <button type="button" onclick="deleteArchiveItem(${localKey})" class="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 text-[11px] font-bold flex items-center gap-1">
                            <i class="fa-solid fa-trash"></i> حذف
                        </button>` : ''}
                </div>
            </div>
        </div>`;
    }).join('') || '<p class="text-center text-xs text-gray-400 py-6">لا توجد مراسلات مطابقة</p>';
}

function renderFinances(finances) {
    document.getElementById('finance-list').innerHTML = finances.map(f => {
        const isInc = (f.transaction_type || '').startsWith('إيراد');
        return `
        <div class="bg-white p-3 rounded-xl shadow-sm flex justify-between items-center border-r-4 ${isInc ? 'border-blue-700' : 'border-red-600'}">
            <div>
                <span class="text-[10px] font-bold text-gray-500">${f.transaction_type} • ${f.transaction_date}</span>
                <h4 class="font-bold text-xs mt-0.5">${f.person_or_entity || '-'}</h4>
                <p class="text-[11px] text-gray-500">${f.description || ''}</p>
            </div>
            <span class="font-extrabold text-sm ${isInc ? 'text-blue-800' : 'text-red-600'}">
                ${isInc ? '+' : '-'}${Number(f.amount || 0).toLocaleString()}
            </span>
        </div>`;
    }).join('') || '<p class="text-center text-xs text-gray-400 py-6">لا توجد قيود مالية</p>';
}

function renderEvents(events) {
    const html = events.map(e => `
        <div class="bg-white p-3 rounded-xl shadow-sm border-r-4 border-blue-700">
            <div class="flex justify-between text-[10px] text-gray-500 font-bold">
                <span>${e.event_type}</span>
                <span>${(e.event_date || '').replace('T', ' ')}</span>
            </div>
            <h4 class="font-bold text-xs mt-1">${e.title}</h4>
            <p class="text-[11px] text-gray-500 mt-0.5"><i class="fa-solid fa-location-dot text-red-600"></i> ${e.location || '-'}</p>
        </div>
    `).join('');
    document.getElementById('events-list').innerHTML = html || '<p class="text-center text-xs text-gray-400 py-6">لا توجد فعاليات مضافة</p>';
    document.getElementById('home-events-list').innerHTML = html || '<p class="text-gray-400 text-center py-2">لا توجد فعاليات مجدولة حالياً</p>';
}

async function updatePendingBadge() {
    const count = await localDB.sync_queue.count();
    const badge = document.getElementById('pending-count');
    if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

function updateConnectionUI(isOnline) {
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('sync-text');
    dot.className = `w-2.5 h-2.5 rounded-full ${isOnline ? 'bg-green-400' : 'bg-red-500'}`;
    text.textContent = isOnline ? 'متصل' : 'وضع أوفلاين';
}

function switchTab(tabId) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
    const navButtons = document.querySelectorAll('nav .nav-btn');
    navButtons.forEach(btn => {
        const target = (btn.getAttribute('onclick') || '').match(/switchTab\('([^']+)'\)/)?.[1];
        if (target === tabId) {
            btn.classList.add('text-blue-800');
            btn.classList.remove('text-gray-500');
        } else {
            btn.classList.remove('text-blue-800');
        }
    });
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

window.addEventListener('online', syncNow);
window.addEventListener('offline', () => updateConnectionUI(false));

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
}

(async function bootApp() {
    bindLoginButtonEvents();
    document.addEventListener('DOMContentLoaded', bindLoginButtonEvents);

    updateConnectionUI(navigator.onLine);
    await updatePendingBadge();
    await refreshAllViews();

    try {
        const { data } = await supabaseClient.auth.getSession();
        if (data?.session?.user) {
            await initializeSession(data.session.user);
        }
    } catch (_) {}
})();
