// ============================================
// FINANCE PAGE (Owner only)
// ============================================

Router.register('finance', async (container) => {
    if (!Auth.isOwner()) {
        container.innerHTML = '<div class="empty-state"><i data-lucide="lock"></i><h3>Không có quyền truy cập</h3><p>Chỉ Chủ trung tâm mới có quyền xem trang Tài chính</p></div>';
        if (window.lucide) lucide.createIcons();
        return;
    }

    let filterMode = 'month';
    let selectedMonth = DB.currentMonth();
    let selectedYear = String(new Date().getFullYear());
    let customStart = DB.today();
    let customEnd = DB.today();
    let records = [];
    let actualClassPnL = [];
    let searchQuery = '';
    let filterType = '';
    let filterCategory = '';

    async function loadData() {
        try {
            if (filterMode === 'month') {
                records = await DB.getFinanceRecords(selectedMonth);
            } else if (filterMode === 'year') {
                records = await DB.getFinanceRecords(selectedYear);
            } else if (filterMode === 'custom') {
                records = await DB.getFinanceRecords({ from: customStart, to: customEnd });
            }

            let fromDate, toDate;
            if (filterMode === 'month') {
                fromDate = `${selectedMonth}-01`;
                const [y, m] = selectedMonth.split('-');
                toDate = new Date(y, m, 0).toISOString().split('T')[0];
            } else if (filterMode === 'year') {
                fromDate = `${selectedYear}-01-01`;
                toDate = `${selectedYear}-12-31`;
            } else {
                fromDate = customStart;
                toDate = customEnd;
            }

            const tSnap = await window.db.collection('tuition').where('paidDate', '>=', fromDate).where('paidDate', '<=', toDate).get();
            const taSnap = await window.db.collection('teacherAttendance').where('date', '>=', fromDate).where('date', '<=', toDate).get();

            const pnlMap = {};
            const classes = await DB.getClasses();
            if (classes) {
                classes.forEach(c => {
                    pnlMap[c.id] = { id: c.id, name: c.name, rev: 0, sal: 0 };
                });
            }

            // Also load students to pro-rate multi-class tuitions
            const students = await DB.getStudents();

            tSnap.docs.forEach(d => {
                const data = d.data();
                if (data.status !== 'paid') return;
                const cid = data.classId || 'Nhiều môn';

                if (cid !== 'Nhiều môn') {
                    // Direct single-class tuition
                    if (!pnlMap[cid]) pnlMap[cid] = { id: cid, name: cid, rev: 0, sal: 0 };
                    pnlMap[cid].rev += (data.amount || 0);
                } else {
                    // Multi-class: pro-rate across the student's enrolled classes
                    const student = data.studentId ? students.find(s => s.id === data.studentId) : null;
                    const classIds = student && student.classIds && student.classIds.length > 0 ? student.classIds : null;

                    if (classIds && classIds.length > 0) {
                        // Calculate total fee for this student across all enrolled classes
                        let totalFee = 0;
                        classIds.forEach(classId => {
                            const cls = classes ? classes.find(c => c.id === classId) : null;
                            const fee = (student.customFees && student.customFees[classId] !== undefined)
                                ? student.customFees[classId]
                                : (cls ? (cls.fee || 0) : 0);
                            totalFee += fee;
                        });

                        // Distribute amount proportionally to each class
                        classIds.forEach(classId => {
                            const cls = classes ? classes.find(c => c.id === classId) : null;
                            const fee = (student.customFees && student.customFees[classId] !== undefined)
                                ? student.customFees[classId]
                                : (cls ? (cls.fee || 0) : 0);
                            const share = totalFee > 0 ? Math.round((data.amount || 0) * fee / totalFee) : 0;
                            if (!pnlMap[classId]) pnlMap[classId] = { id: classId, name: cls ? cls.name : classId, rev: 0, sal: 0 };
                            pnlMap[classId].rev += share;
                        });
                    } else {
                        // Fallback: no student info, lump into Nhiều môn
                        if (!pnlMap['Nhiều môn']) pnlMap['Nhiều môn'] = { id: 'Nhiều môn', name: 'Nhiều môn', rev: 0, sal: 0 };
                        pnlMap['Nhiều môn'].rev += (data.amount || 0);
                    }
                }
            });

            taSnap.docs.forEach(d => {
                const data = d.data();
                const cid = data.classId;
                if (!cid) return;
                if (!pnlMap[cid]) pnlMap[cid] = { id: cid, name: cid, rev: 0, sal: 0 };
                let netSal = (data.salary || 0);
                if (data.salaryMultiplier !== undefined) netSal *= data.salaryMultiplier;
                if (data.penaltyAmount) netSal -= data.penaltyAmount;
                pnlMap[cid].sal += Math.max(0, netSal);
            });

            if (classes) {
                Object.values(pnlMap).forEach(item => {
                    const c = classes.find(x => x.id === item.id);
                    if (c) item.name = c.name;
                });
            }

            actualClassPnL = Object.values(pnlMap).filter(item => item.rev > 0 || item.sal > 0 || (classes && classes.some(c=>c.id===item.id)));
            actualClassPnL.forEach(item => {
                item.profit = item.rev - item.sal;
                item.margin = item.rev > 0 ? (item.profit / item.rev) * 100 : 0;
            });
            actualClassPnL.sort((a, b) => b.profit - a.profit);
        } catch(e) { console.warn(e); }
        renderContent();
    }

    await loadData();

    function getSummary() {
        let revenue = 0, expense = 0;
        records.forEach(r => {
            if (r.type === 'revenue') revenue += (r.amount || 0);
            else if (r.type === 'expense') expense += (r.amount || 0);
        });
        return { revenue, expense, profit: revenue - expense };
    }

    function getCategoryBadge(cat) {
        const colors = {
            'Học phí': 'success', 'Lương GV': 'info', 'Điện nước': 'warning',
            'Thuê mặt bằng': 'danger', 'Vật tư': 'neutral', 'Khác': 'primary'
        };
        return colors[cat] || 'neutral';
    }

    function getFilteredRecords() {
        const q = (searchQuery || '').trim().toLowerCase();
        let qDigits = q.replace(/[.,\s₫đ]/g, '');
        if (/^\d+k$/.test(qDigits)) {
            qDigits = String(parseInt(qDigits, 10) * 1000);
        }

        return records.filter(r => {
            if (filterType && r.type !== filterType) return false;
            if (filterCategory && (r.category || '') !== filterCategory) return false;
            if (!q) return true;

            const descStr = (r.description || '').toLowerCase();
            const catStr = (r.category || '').toLowerCase();
            const dateStr = `${r.date || ''} ${DB.formatDate(r.date).toLowerCase()}`;
            const amountNum = String(r.amount || 0);
            const amountFormatted = DB.formatCurrency(r.amount || 0).toLowerCase();

            const matchText = descStr.includes(q) || catStr.includes(q) || dateStr.includes(q);
            const matchAmount = (qDigits && /^\d+$/.test(qDigits) && amountNum.includes(qDigits)) || amountFormatted.includes(q);
            return matchText || matchAmount;
        });
    }

    function renderFilterBar() {
        const bar = document.getElementById('finance-filter-bar');
        if (!bar) return;
        
        let inputsHtml = '';
        if (filterMode === 'month') {
            inputsHtml = `<input type="month" class="input" value="${selectedMonth}" onchange="FinancePage.changeFilter('month', this.value)" style="max-width:170px;">`;
        } else if (filterMode === 'year') {
            inputsHtml = `<input type="number" class="input" value="${selectedYear}" placeholder="Năm (VD: 2024)" onchange="FinancePage.changeFilter('year', this.value)" style="width:120px;">`;
        } else if (filterMode === 'custom') {
            inputsHtml = `
                <input type="date" class="input" value="${customStart}" onchange="FinancePage.changeFilter('customStart', this.value)" style="max-width:155px;">
                <span style="display:flex;align-items:center;color:var(--text-muted);">-</span>
                <input type="date" class="input" value="${customEnd}" onchange="FinancePage.changeFilter('customEnd', this.value)" style="max-width:155px;">
            `;
        }

        const defaultCategories = ['Học phí', 'Lương GV', 'Điện nước', 'Thuê mặt bằng', 'Vật tư', 'Khác'];
        const extraCategories = [...new Set(records.map(r => r.category).filter(c => c && !defaultCategories.includes(c)))];
        const allCategories = [...defaultCategories, ...extraCategories];

        bar.innerHTML = `
            <select class="select" onchange="FinancePage.changeFilterMode(this.value)" style="width:145px;">
                <option value="month" ${filterMode === 'month' ? 'selected' : ''}>Theo tháng</option>
                <option value="year" ${filterMode === 'year' ? 'selected' : ''}>Theo năm</option>
                <option value="custom" ${filterMode === 'custom' ? 'selected' : ''}>Tùy chỉnh</option>
            </select>
            ${inputsHtml}
            <div style="position:relative;flex:1;min-width:220px;max-width:340px;">
                <input type="text" class="input" id="finance-search-input" value="${(searchQuery || '').replace(/"/g, '&quot;')}" placeholder="🔍 Tìm mô tả hoặc số tiền (VD: 625000, Toán 10...)" oninput="FinancePage.onSearchInput(this.value)" style="width:100%;padding-right:28px;">
                ${searchQuery ? `<button type="button" onclick="FinancePage.onSearchInput('', true)" title="Xóa tìm kiếm" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:14px;">✕</button>` : ''}
            </div>
            <select class="select" id="finance-type-filter" onchange="FinancePage.onTypeFilter(this.value)" style="width:165px;">
                <option value="" ${!filterType ? 'selected' : ''}>-- Tất cả Loại --</option>
                <option value="revenue" ${filterType === 'revenue' ? 'selected' : ''}>🟢 Khoản Thu</option>
                <option value="expense" ${filterType === 'expense' ? 'selected' : ''}>🔴 Khoản Chi</option>
            </select>
            <select class="select" id="finance-category-filter" onchange="FinancePage.onCategoryFilter(this.value)" style="width:185px;">
                <option value="" ${!filterCategory ? 'selected' : ''}>-- Tất cả Danh mục --</option>
                ${allCategories.map(cat => `<option value="${cat}" ${filterCategory === cat ? 'selected' : ''}>📁 ${cat}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" id="finance-reset-btn" onclick="FinancePage.resetFilters()" style="display:${(searchQuery || filterType || filterCategory) ? 'inline-flex' : 'none'};">
                ✕ Bỏ lọc
            </button>
        `;
    }

    function buildRecordsSectionHtml(periodLabel) {
        const filtered = getFilteredRecords();
        const isFiltered = Boolean((searchQuery && searchQuery.trim()) || filterType || filterCategory);

        let filteredRev = 0, filteredExp = 0;
        filtered.forEach(r => {
            if (r.type === 'revenue') filteredRev += (r.amount || 0);
            else if (r.type === 'expense') filteredExp += (r.amount || 0);
        });
        const filteredNet = filteredRev - filteredExp;

        const filterSummaryBanner = isFiltered ? `
            <div style="padding:10px 16px;background:var(--bg-glass);border-bottom:1px solid var(--border-color);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;">
                <div>
                    🔍 Kết quả lọc: <strong>${filtered.length}</strong> / ${records.length} bản ghi
                    ${filterType ? `<span class="badge badge-${filterType === 'revenue' ? 'success' : 'danger'}" style="margin-left:6px;">${filterType === 'revenue' ? 'Khoản Thu' : 'Khoản Chi'}</span>` : ''}
                    ${filterCategory ? `<span class="badge badge-${getCategoryBadge(filterCategory)}" style="margin-left:6px;">${filterCategory}</span>` : ''}
                    ${searchQuery ? `<span class="badge badge-neutral" style="margin-left:6px;">Từ khóa: "${searchQuery}"</span>` : ''}
                </div>
                <div style="display:flex;gap:14px;flex-wrap:wrap;">
                    <span>Tổng thu lọc: <strong style="color:var(--success-500);">+${DB.formatCurrency(filteredRev)}</strong></span>
                    <span>Tổng chi lọc: <strong style="color:var(--danger-500);">-${DB.formatCurrency(filteredExp)}</strong></span>
                    <span>Chênh lệch: <strong style="color:${filteredNet >= 0 ? 'var(--info-500)' : 'var(--danger-500)'};">${DB.formatCurrency(filteredNet)}</strong></span>
                </div>
            </div>
        ` : '';

        return `
            <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                <h3>Chi tiết thu/chi ${periodLabel}</h3>
                <span class="badge badge-neutral">${isFiltered ? `${filtered.length} / ${records.length} bản ghi` : `${records.length} bản ghi`}</span>
            </div>
            ${filterSummaryBanner}
            <div class="table-container">
                <table>
                    <thead>
                        <tr><th>Ngày</th><th>Loại</th><th>Danh mục</th><th>Mô tả</th><th style="text-align:right;">Số tiền</th><th>Thao tác</th></tr>
                    </thead>
                    <tbody>
                        ${filtered.length === 0 ? `<tr><td colspan="6"><div class="empty-state"><p>${isFiltered ? 'Không tìm thấy bản ghi thu/chi phù hợp với bộ lọc' : 'Chưa có dữ liệu'}</p></div></td></tr>` :
                        filtered.map(r => `<tr style="background:${r.type === 'revenue' ? 'rgba(34,197,94,0.03)' : 'rgba(239,68,68,0.03)'};">
                            <td>${DB.formatDate(r.date)}</td>
                            <td><span class="badge badge-${r.type === 'revenue' ? 'success' : 'danger'}">${r.type === 'revenue' ? 'Thu' : 'Chi'}</span></td>
                            <td><span class="badge badge-${getCategoryBadge(r.category)}">${r.category || '—'}</span></td>
                            <td>${r.description || ''}</td>
                            <td style="text-align:right;font-weight:700;color:${r.type === 'revenue' ? 'var(--success-400)' : 'var(--danger-400)'};">
                                ${r.type === 'revenue' ? '+' : '-'}${DB.formatCurrency(r.amount || 0)}
                            </td>
                            <td>
                                <div class="table-actions">
                                    <button class="btn-icon" title="Sửa" onclick="FinancePage.edit('${r.id}')"><i data-lucide="pencil"></i></button>
                                    <button class="btn-icon" title="Xóa" onclick="FinancePage.remove('${r.id}')"><i data-lucide="trash-2"></i></button>
                                </div>
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    function getPeriodLabel() {
        if (filterMode === 'month') {
            return `tháng ${selectedMonth.split('-')[1]}/${selectedMonth.split('-')[0]}`;
        } else if (filterMode === 'year') {
            return `năm ${selectedYear}`;
        }
        return `từ ${DB.formatDate(customStart)} đến ${DB.formatDate(customEnd)}`;
    }

    function renderRecordsSectionOnly() {
        const card = document.getElementById('finance-records-card');
        if (!card) return;
        card.innerHTML = buildRecordsSectionHtml(getPeriodLabel());
        const resetBtn = document.getElementById('finance-reset-btn');
        if (resetBtn) {
            resetBtn.style.display = (searchQuery || filterType || filterCategory) ? 'inline-flex' : 'none';
        }
        if (window.lucide) lucide.createIcons();
    }

    function renderContent() {
        const content = document.getElementById('finance-content');
        if (!content) return;

        const summary = getSummary();
        const periodLabel = getPeriodLabel();

        content.innerHTML = `
            <div class="finance-summary stagger">
                <div class="finance-summary-item revenue">
                    <div class="amount">${DB.formatCurrency(summary.revenue)}</div>
                    <div class="label">Doanh thu ${periodLabel}</div>
                </div>
                <div class="finance-summary-item expense">
                    <div class="amount">${DB.formatCurrency(summary.expense)}</div>
                    <div class="label">Chi phí ${periodLabel}</div>
                </div>
                <div class="finance-summary-item profit">
                    <div class="amount" style="color: ${summary.profit < 0 ? 'var(--danger-500)' : (summary.profit > 0 ? 'var(--info-500)' : '')} !important;">${DB.formatCurrency(summary.profit)}</div>
                    <div class="label">Lợi nhuận ${periodLabel}</div>
                </div>
            </div>

            <div class="card mb-8">
                <div class="card-header"><h3>📊 Biểu đồ tài chính năm ${DB.currentYear()}</h3></div>
                <div class="card-body">
                    <div class="chart-container"><canvas id="financeChart"></canvas></div>
                </div>
            </div>

            <div class="card mb-8" id="finance-records-card">
                ${buildRecordsSectionHtml(periodLabel)}
            </div>
            
            <div class="card">
                <div class="card-header">
                    <h3>Lãi / Lỗ Thực tế Theo Lớp (${periodLabel})</h3>
                </div>
                <div class="table-container">
                    <table>
                        <thead>
                            <tr>
                                <th>Lớp</th>
                                <th style="text-align:right;">Doanh thu (Thực thu)</th>
                                <th style="text-align:right;">Lương GV (Thực chi)</th>
                                <th style="text-align:right;">Lợi nhuận</th>
                                <th style="text-align:center;">Biên LN</th>
                                <th style="text-align:center;">Trạng thái</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${actualClassPnL.length === 0 ? '<tr><td colspan="6"><div class="empty-state"><p>Chưa có dữ liệu</p></div></td></tr>' :
                            actualClassPnL.map(c => {
                                const isLoss = c.profit < 0;
                                const profitColor = isLoss ? 'var(--danger-500)' : 'var(--success-500)';
                                const statusBadge = isLoss
                                    ? `<span class="badge badge-danger">📉 Lỗ</span>`
                                    : c.profit === 0
                                        ? `<span class="badge badge-warning">⚖️ Hoà vốn</span>`
                                        : c.margin >= 50
                                            ? `<span class="badge badge-success">🔥 Lãi tốt</span>`
                                            : `<span class="badge badge-success">✓ Có lãi</span>`;

                                return `
                                    <tr style="background:${isLoss ? 'rgba(239,68,68,0.03)' : ''};">
                                        <td style="font-weight:600;">${c.name}</td>
                                        <td style="text-align:right;color:#3b82f6;">${DB.formatCurrency(c.rev)}</td>
                                        <td style="text-align:right;color:var(--danger-400);">${DB.formatCurrency(c.sal)}</td>
                                        <td style="text-align:right;font-weight:700;color:${profitColor};">${DB.formatCurrency(c.profit)}</td>
                                        <td style="text-align:center;font-weight:600;color:${profitColor};">${c.margin.toFixed(0)}%</td>
                                        <td style="text-align:center;">${statusBadge}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                        <tfoot>
                            <tr style="background:var(--bg-alt);font-weight:700;">
                                <td style="text-align:right;text-transform:uppercase;">Tổng cộng:</td>
                                <td style="text-align:right;color:#3b82f6;">${DB.formatCurrency(actualClassPnL.reduce((sum, c) => sum + c.rev, 0))}</td>
                                <td style="text-align:right;color:var(--danger-400);">${DB.formatCurrency(actualClassPnL.reduce((sum, c) => sum + c.sal, 0))}</td>
                                <td style="text-align:right;color:${actualClassPnL.reduce((sum, c) => sum + c.profit, 0) >= 0 ? 'var(--success-500)' : 'var(--danger-500)'};">${DB.formatCurrency(actualClassPnL.reduce((sum, c) => sum + c.profit, 0))}</td>
                                <td style="text-align:center;color:${actualClassPnL.reduce((sum, c) => sum + c.profit, 0) >= 0 ? 'var(--success-500)' : 'var(--danger-500)'};">${(actualClassPnL.reduce((sum, c) => sum + c.rev, 0) > 0 ? (actualClassPnL.reduce((sum, c) => sum + c.profit, 0) / actualClassPnL.reduce((sum, c) => sum + c.rev, 0)) * 100 : 0).toFixed(0)}%</td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>
        `;
        if (window.lucide) lucide.createIcons();

        // Render chart
        renderChart();
    }

    async function renderChart() {
        try {
            const summary = await DB.getMonthlyFinanceSummary(DB.currentYear());
            const ctx = document.getElementById('financeChart');
            if (!ctx) return;

            new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: summary.map(s => s.monthName),
                    datasets: [
                        {
                            label: 'Doanh thu',
                            data: summary.map(s => s.revenue),
                            backgroundColor: 'rgba(34, 197, 94, 0.7)',
                            borderColor: 'rgba(34, 197, 94, 1)',
                            borderWidth: 1,
                            borderRadius: 4
                        },
                        {
                            label: 'Chi phí',
                            data: summary.map(s => s.expense),
                            backgroundColor: 'rgba(239, 68, 68, 0.7)',
                            borderColor: 'rgba(239, 68, 68, 1)',
                            borderWidth: 1,
                            borderRadius: 4
                        },
                        {
                            label: 'Lợi nhuận',
                            data: summary.map(s => s.profit),
                            type: 'line',
                            borderColor: 'rgba(99, 102, 241, 1)',
                            backgroundColor: 'rgba(99, 102, 241, 0.1)',
                            borderWidth: 3,
                            pointRadius: 5,
                            pointBackgroundColor: 'rgba(99, 102, 241, 1)',
                            fill: true,
                            tension: 0.3
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { labels: { color: '#94a3b8', font: { family: 'Inter', size: 12 } } },
                        tooltip: {
                            callbacks: {
                                label: (ctx) => ctx.dataset.label + ': ' + DB.formatCurrency(ctx.raw)
                            }
                        }
                    },
                    scales: {
                        x: { ticks: { color: '#64748b' }, grid: { color: 'rgba(255,255,255,0.05)' } },
                        y: {
                            ticks: {
                                color: '#64748b',
                                callback: v => {
                                    if (Math.abs(v) >= 1000000) return (v/1000000).toFixed(1) + 'M';
                                    if (Math.abs(v) >= 1000) return (v/1000).toFixed(0) + 'K';
                                    return v;
                                }
                            },
                            grid: { color: 'rgba(255,255,255,0.05)' }
                        }
                    }
                }
            });
        } catch(e) { console.warn('Chart error:', e); }
    }

    container.innerHTML = `
        <div class="page-header">
            <div>
                <h1 class="page-title"><i data-lucide="trending-up"></i> Quản lý Tài chính</h1>
                <p class="page-subtitle">Doanh thu, chi phí & lợi nhuận</p>
            </div>
            <div class="page-actions">
                <button class="btn btn-primary" onclick="FinancePage.showAdd()"><i data-lucide="plus"></i> Thêm thu/chi</button>
            </div>
        </div>

        <div class="filter-bar" id="finance-filter-bar" style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center;"></div>

        <div id="finance-content"></div>
    `;

    renderFilterBar();
    renderContent();

    window.FinancePage = {
        changeFilterMode(mode) {
            filterMode = mode;
            renderFilterBar();
            loadData();
        },

        changeFilter(field, val) {
            if (field === 'month') selectedMonth = val;
            else if (field === 'year') selectedYear = val;
            else if (field === 'customStart') customStart = val;
            else if (field === 'customEnd') customEnd = val;
            loadData();
        },

        onSearchInput(val, clearInput = false) {
            searchQuery = val || '';
            if (clearInput) {
                const inp = document.getElementById('finance-search-input');
                if (inp) inp.value = '';
            }
            renderRecordsSectionOnly();
        },

        onTypeFilter(val) {
            filterType = val || '';
            renderRecordsSectionOnly();
        },

        onCategoryFilter(val) {
            filterCategory = val || '';
            renderRecordsSectionOnly();
        },

        resetFilters() {
            searchQuery = '';
            filterType = '';
            filterCategory = '';
            renderFilterBar();
            renderRecordsSectionOnly();
        },

        showAdd() {
            Modal.show({
                title: 'Thêm khoản thu/chi',
                content: `
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Loại *</label>
                            <select class="select" id="f-type">
                                <option value="revenue">Thu (Doanh thu)</option>
                                <option value="expense">Chi (Chi phí)</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Danh mục</label>
                            <select class="select" id="f-category">
                                <option value="Học phí">Học phí</option>
                                <option value="Lương GV">Lương GV</option>
                                <option value="Điện nước">Điện nước</option>
                                <option value="Thuê mặt bằng">Thuê mặt bằng</option>
                                <option value="Vật tư">Vật tư</option>
                                <option value="Khác">Khác</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Mô tả</label>
                        <input type="text" class="input" id="f-desc" placeholder="VD: Thu học phí tháng 6 lớp Toán 12">
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Số tiền (VNĐ) *</label>
                            <input type="number" class="input" id="f-amount" placeholder="0">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Ngày *</label>
                            <input type="date" class="input" id="f-date" value="${DB.today()}">
                        </div>
                    </div>
                `,
                footer: `
                    <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                    <button class="btn btn-primary" onclick="FinancePage.saveNew()">Lưu</button>
                `
            });
        },

        async saveNew() {
            const amount = parseInt(document.getElementById('f-amount').value);
            const date = document.getElementById('f-date').value;
            if (!amount || !date) { Toast.warning('Thiếu thông tin', 'Vui lòng nhập số tiền và ngày'); return; }

            try {
                await DB.addFinanceRecord({
                    type: document.getElementById('f-type').value,
                    category: document.getElementById('f-category').value,
                    description: document.getElementById('f-desc').value || '',
                    amount,
                    date,
                    createdBy: window.currentUser.id
                });
                Modal.close();
                Toast.success('Thành công', 'Đã thêm bản ghi');
                records = await DB.getFinanceRecords(selectedMonth);
                renderContent();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        async edit(id) {
            const r = records.find(rec => rec.id === id);
            if (!r) return;

            Modal.show({
                title: 'Sửa khoản thu/chi',
                content: `
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Loại</label>
                            <select class="select" id="f-type">
                                <option value="revenue" ${r.type === 'revenue' ? 'selected' : ''}>Thu</option>
                                <option value="expense" ${r.type === 'expense' ? 'selected' : ''}>Chi</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Danh mục</label>
                            <select class="select" id="f-category">
                                ${['Học phí','Lương GV','Điện nước','Thuê mặt bằng','Vật tư','Khác'].map(c =>
                                    `<option value="${c}" ${r.category === c ? 'selected' : ''}>${c}</option>`
                                ).join('')}
                            </select>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Mô tả</label>
                        <input type="text" class="input" id="f-desc" value="${r.description || ''}">
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Số tiền</label>
                            <input type="number" class="input" id="f-amount" value="${r.amount || 0}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Ngày</label>
                            <input type="date" class="input" id="f-date" value="${r.date || ''}">
                        </div>
                    </div>
                `,
                footer: `
                    <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                    <button class="btn btn-primary" onclick="FinancePage.saveEdit('${id}')">Cập nhật</button>
                `
            });
        },

        async saveEdit(id) {
            try {
                await DB.updateFinanceRecord(id, {
                    type: document.getElementById('f-type').value,
                    category: document.getElementById('f-category').value,
                    description: document.getElementById('f-desc').value || '',
                    amount: parseInt(document.getElementById('f-amount').value) || 0,
                    date: document.getElementById('f-date').value
                });
                Modal.close();
                Toast.success('Đã cập nhật');
                records = await DB.getFinanceRecords(selectedMonth);
                renderContent();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        remove(id) {
            Modal.confirm({ title: 'Xóa bản ghi', message: 'Xóa bản ghi thu/chi này?', confirmText: 'Xóa', danger: true });
            Modal.bindConfirm(async () => {
                await DB.deleteFinanceRecord(id);
                Toast.success('Đã xóa');
                records = await DB.getFinanceRecords(selectedMonth);
                renderContent();
            });
        }
    };
});
