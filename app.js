// ==========================================
// 1. إعدادات الاتصال بـ Supabase (مربوطة بمشروعك)
// ==========================================
const SUPABASE_URL = 'https://leywjxyfcjanjtihljyz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_dZpmwGsq0SBZ71aGiPYKuQ_iYY42WKH';
const PRESIDENT_EMAIL = 'elementsampang22@gmail.com';
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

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

// ==========================================
// 3. إدارة الدخول والصلاحيات (11 عضواً)
// ==========================================
async function handleLogin() {
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errorEl = document.getElementById('login-error');
    const btn = document.getElementById('login-submit-btn');

    btn.textContent = 'جاري التحقق...';
    errorEl.classList.add('hidden');

    let { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

    if (error && email.toLowerCase() === PRESIDENT_EMAIL.toLowerCase()) {
        const signUpRes = await supabaseClient.auth.signUp({ email, password });
        if (!signUpRes.error && signUpRes.data?.user) {
            data = signUpRes.data;
            error = null;
        }
    }

    btn.textContent = 'دخول إلى النظام';

    if (error || !data?.user) {
        errorEl.textContent = error?.message || 'تعذر تسجيل الدخول، تأكد من الاتصال بالإنترنت وصحة البيانات';
        errorEl.classList.remove('hidden');
        return;
    }
    await initializeSession(data.user);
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
                await localDB.finance
