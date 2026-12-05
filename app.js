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
// 4. أقسام الأرشيف والسنوات والمعاينة والمسح الضوئي
// ==========================================
async function ensureDefaultSections() {
    if (!localDB.archive_sections) return;
    const count = await localDB.archive_sections.count();
    if (count === 0) {
        await localDB.archive_sections.bulkAdd([
            { name: 'مراسلات رسمية' },
            { name: 'قرارات إدارية' },
            { name: 'محاضر اجتماعات' },
            { name: 'عقود واتفاقيات' }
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

async function openScannerModal() {
    await populateArchiveSectionsUI();
    document.getElementById('arc-date').valueAsDate = new Date();
    selectedFileBlob = null;
    selectedFileName = '';
    document.getElementById('scan-preview-container').classList.add('hidden');
    document.getElementById('file-name-display').textContent = '';
    openModal('archive-modal');
}

function processScannedImage(event) {
    const file = event.target.files[0];
    if (!file) return;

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
    const file = event.target.files[0];
    if (!file) return;
    selectedSourceType = 'إلكتروني';
    selectedFileBlob = file;
    selectedFileName = sanitizeStorageFileName(file.name);
    document.getElementById('scan-preview-container').classList.add('hidden');
    document.getElementById('file-name-display').textContent = `الملف المرفق: ${file.name}`;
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

    const record = {
        ref_number: document.getElementById('arc-ref').value || 'بدون رقم',
        title: document.getElementById('arc-title').value,
        archive_type: document.getElementById('arc-type').value,
        section_name: sectionName,
        source_type: selectedSourceType,
        sender_or_recipient: document.getElementById('arc-entity').value,
        document_date: selectedDate,
        created_by: currentUser?.id,
        sync_status: 'pending',
        local_preview: selectedFileBlob ? URL.createObjectURL(selectedFileBlob) : null
    };

    if (!record.title) return alert('يرجى كتابة موضوع المراسلة');

    const localId = await localDB.archives.add(record);
    await localDB.sync_queue.add({
        table_name: 'archives',
        local_id: localId,
        payload: { ...record, local_preview: undefined },
        file_blob: selectedFileBlob,
        file_name: selectedFileName
    });

    document.getElementById('arc-ref').value = '';
    document.getElementById('arc-title').value = '';
    document.getElementById('arc-entity').value = '';

    closeModal('archive-modal');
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
            ${hasDoc ? `
                <button type="button" onclick="openArchiveDocument('${localKey}', '${safeUrl}')" class="inline-block mt-2 text-xs text-blue-800 font-bold underline">
                    <i class="fa-solid fa-paperclip"></i> عرض الوثيقة (${a.source_type || 'مرفق'})
                </button>` : ''}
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
