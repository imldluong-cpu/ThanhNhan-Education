// ============================================
// GRADES PAGE - Overall Stats, Class Update Status & Per-Class Management
// ============================================

Router.register('grades', async (container) => {
    const canEdit = Auth.hasAnyRole('owner', 'teacher');
    let classes = [], allGrades = [], allStudents = [], teachers = [];
    let grades = [], students = [];
    let selectedClassId = '';
    let selectedExamFilter = 'major'; // 'major' | 'GK1' | 'CK1' | 'GK2' | 'CK2' | 'all'
    let statusFilter = 'all'; // 'all' | 'updated' | 'missing'
    let gradeChartInstance = null;

    const MAJOR_KEYS = ['GK1', 'CK1', 'GK2', 'CK2'];

    async function loadInitialData() {
        try {
            const [clsList, gradeList, stuList, teacherList] = await Promise.all([
                Auth.isTeacher() ? DB.getClassesByTeacher(window.currentUser.id) : DB.getClasses(),
                DB.getAllGrades().catch(() => []),
                DB.getStudents().catch(() => []),
                DB.getTeachers().catch(() => [])
            ]);
            classes = (clsList || []).filter(c => c.status !== 'inactive');
            allGrades = gradeList || [];
            allStudents = stuList || [];
            teachers = teacherList || [];
        } catch(e) { console.warn(e); }
    }

    await loadInitialData();

    function getTeacherNames(teacherIds) {
        if (!teacherIds || teacherIds.length === 0) return '—';
        return teacherIds.map(id => {
            const t = teachers.find(x => x.id === id);
            return t ? (t.displayName || t.email) : id;
        }).filter(Boolean).join(', ') || '—';
    }

    function matchesExamFilter(examName, filterKey) {
        const name = (examName || '').toUpperCase();
        if (filterKey === 'all') return true;
        if (filterKey === 'major') return MAJOR_KEYS.some(k => name.includes(k));
        return name.includes(filterKey);
    }

    function getExamFilterLabel(filterKey) {
        if (filterKey === 'major') return 'các kỳ thi chính (GK1, CK1, GK2, CK2)';
        if (filterKey === 'all') return 'tất cả bài kiểm tra';
        return `kỳ thi ${filterKey}`;
    }

    function computeScoreStats(gradeList) {
        let count8OrAbove = 0, countBelow8 = 0, totalScores = 0;
        const scoreDist = { '0-4': 0, '4.5-6': 0, '6.5-7.5': 0, '8-10': 0 };

        gradeList.forEach(g => {
            const max = parseFloat(g.maxScore) || 10;
            Object.values(g.scores || {}).forEach(score => {
                if (score === '' || score === null || score === undefined) return;
                const normalized = (parseFloat(score) / max) * 10;
                if (isNaN(normalized)) return;
                totalScores++;
                if (normalized >= 8) count8OrAbove++; else countBelow8++;

                if (normalized < 4.5) scoreDist['0-4']++;
                else if (normalized < 6.5) scoreDist['4.5-6']++;
                else if (normalized < 8) scoreDist['6.5-7.5']++;
                else scoreDist['8-10']++;
            });
        });

        const pct8 = totalScores > 0 ? Math.round((count8OrAbove / totalScores) * 100) : null;
        return { count8OrAbove, countBelow8, totalScores, scoreDist, pct8 };
    }

    function drawDoughnutChart(canvasId, scoreDist) {
        setTimeout(() => {
            const ctx = document.getElementById(canvasId);
            if (!ctx || !window.Chart) return;
            if (gradeChartInstance) {
                gradeChartInstance.destroy();
                gradeChartInstance = null;
            }
            gradeChartInstance = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: ['0-4 điểm', '4.5-6 điểm', '6.5-7.5 điểm', '8-10 điểm'],
                    datasets: [{
                        data: [scoreDist['0-4'], scoreDist['4.5-6'], scoreDist['6.5-7.5'], scoreDist['8-10']],
                        backgroundColor: ['#ef4444', '#f59e0b', '#3b82f6', '#22c55e'],
                        borderWidth: 0
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            position: 'right',
                            labels: { color: '#64748b', font: { size: 12, weight: '500' } }
                        }
                    }
                }
            });
        }, 60);
    }

    async function loadGrades() {
        if (!selectedClassId) {
            grades = [];
            students = [];
            allGrades = await DB.getAllGrades().catch(() => allGrades);
            return;
        }
        try {
            const [clsGrades, clsStudents] = await Promise.all([
                DB.getGrades(selectedClassId),
                DB.getStudentsByClass(selectedClassId)
            ]);
            grades = clsGrades || [];
            students = clsStudents || [];
            // Keep allGrades synced in memory
            allGrades = allGrades.filter(g => g.classId !== selectedClassId).concat(grades);
        } catch(e) { console.warn(e); }
    }

    function renderOverview() {
        const area = document.getElementById('grades-area');
        if (!area) return;

        const classIdsSet = new Set(classes.map(c => c.id));
        const relevantGrades = allGrades.filter(g => classIdsSet.has(g.classId) && matchesExamFilter(g.examName, selectedExamFilter));
        const overallStats = computeScoreStats(relevantGrades);

        // Compute per-class update status
        const classRows = classes.map(c => {
            const clsStudents = allStudents.filter(s => s.status === 'active' && (s.classIds || []).includes(c.id));
            const clsAllGrades = allGrades.filter(g => g.classId === c.id);
            const clsMatchedGrades = clsAllGrades.filter(g => matchesExamFilter(g.examName, selectedExamFilter));

            let scoredEntries = 0;
            const examTags = clsMatchedGrades.map(g => {
                const count = Object.values(g.scores || {}).filter(v => v !== '' && v !== null && v !== undefined && !isNaN(parseFloat(v))).length;
                scoredEntries += count;
                return { name: g.examName || 'Bài KT', count, total: clsStudents.length, date: g.date || '' };
            });

            const hasAnyScore = scoredEntries > 0;
            const latestExam = examTags[0];
            const isComplete = hasAnyScore && clsStudents.length > 0 && examTags.some(e => e.count >= clsStudents.length);
            const status = !hasAnyScore ? 'missing' : (isComplete || clsStudents.length === 0 ? 'updated' : 'partial');
            const stats = computeScoreStats(clsMatchedGrades);

            return {
                cls: c,
                studentCount: clsStudents.length,
                teacherNames: getTeacherNames(c.teacherIds),
                examTags,
                hasAnyScore,
                status,
                stats,
                latestDate: latestExam ? latestExam.date : ''
            };
        });

        // Sort: Chưa cập nhật -> Đang nhập -> Đã cập nhật, then by grade number & name
        const statusOrder = { missing: 0, partial: 1, updated: 2 };
        const getGradeNum = (str) => {
            const m = (str || '').match(/\d+/);
            return m ? parseInt(m[0], 10) : 999;
        };
        classRows.sort((a, b) => {
            if (statusOrder[a.status] !== statusOrder[b.status]) return statusOrder[a.status] - statusOrder[b.status];
            const ga = getGradeNum(a.cls.name), gb = getGradeNum(b.cls.name);
            if (ga !== gb) return ga - gb;
            return (a.cls.name || '').localeCompare(b.cls.name || '');
        });

        const updatedCount = classRows.filter(r => r.status === 'updated' || r.status === 'partial').length;
        const missingCount = classRows.filter(r => r.status === 'missing').length;
        const fullCount = classRows.filter(r => r.status === 'updated').length;
        const partialCount = classRows.filter(r => r.status === 'partial').length;

        const filteredRows = classRows.filter(r => {
            if (statusFilter === 'updated') return r.status === 'updated' || r.status === 'partial';
            if (statusFilter === 'missing') return r.status === 'missing';
            return true;
        });

        const filterLabel = getExamFilterLabel(selectedExamFilter);
        const pctColor = overallStats.pct8 === null ? 'var(--text-muted)'
            : overallStats.pct8 >= 80 ? 'var(--success-500)'
            : overallStats.pct8 >= 50 ? 'var(--warning-500)'
            : 'var(--danger-500)';

        const summaryCardHtml = `
            <div class="card mb-6">
                <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                    <h3>📊 Thống kê chất lượng chung toàn trung tâm (Dựa trên ${filterLabel})</h3>
                    <span class="badge badge-info">${updatedCount}/${classes.length} lớp đã có điểm</span>
                </div>
                <div class="card-body" style="display:flex;gap:32px;align-items:center;flex-wrap:wrap;">
                    <div style="flex:1;min-width:240px;">
                        <div style="font-size:3rem;font-weight:700;color:${pctColor};">
                            ${overallStats.pct8 !== null ? `${overallStats.pct8}%` : '—'}
                        </div>
                        <div style="color:var(--text-secondary);">Tỉ lệ đạt >= 8 điểm toàn trung tâm (Ngưỡng lý tưởng)</div>
                        <div style="margin-top:16px;display:flex;flex-direction:column;gap:6px;">
                            <div style="display:flex;justify-content:space-between;">
                                <span style="color:var(--success-500);font-weight:600;">>= 8 điểm</span>
                                <strong>${overallStats.count8OrAbove} lượt</strong>
                            </div>
                            <div style="display:flex;justify-content:space-between;">
                                <span style="color:var(--danger-500);font-weight:600;">< 8 điểm</span>
                                <strong>${overallStats.countBelow8} lượt</strong>
                            </div>
                            <div style="display:flex;justify-content:space-between;padding-top:6px;border-top:1px dashed var(--border-color);">
                                <span style="color:var(--text-muted);">Tổng số lượt điểm đã nhập</span>
                                <strong>${overallStats.totalScores} lượt (${relevantGrades.length} bài KT)</strong>
                            </div>
                        </div>
                    </div>
                    ${overallStats.totalScores > 0 ? `
                        <div style="width:270px;height:220px;position:relative;">
                            <canvas id="gradeOverviewPieChart"></canvas>
                        </div>
                    ` : `
                        <div style="flex:1;min-width:220px;text-align:center;color:var(--text-muted);padding:24px;background:var(--bg-glass);border-radius:10px;">
                            Chưa có dữ liệu điểm cho ${filterLabel}
                        </div>
                    `}
                </div>
            </div>
        `;

        const statusCardHtml = `
            <div class="card">
                <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
                    <h3>📋 Tình trạng cập nhật điểm theo từng lớp (${filterLabel})</h3>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-sm ${statusFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" onclick="GradesPage.setStatusFilter('all')">
                            Tất cả (${classRows.length})
                        </button>
                        <button class="btn btn-sm ${statusFilter === 'updated' ? 'btn-success' : 'btn-secondary'}" onclick="GradesPage.setStatusFilter('updated')">
                            ✅ Đã cập nhật (${updatedCount}${partialCount > 0 ? ` • ${fullCount} đủ, ${partialCount} chấm dở` : ''})
                        </button>
                        <button class="btn btn-sm ${statusFilter === 'missing' ? 'btn-danger' : 'btn-secondary'}" onclick="GradesPage.setStatusFilter('missing')">
                            ❌ Chưa cập nhật (${missingCount})
                        </button>
                    </div>
                </div>
                <div class="table-container">
                    <table>
                        <thead>
                            <tr>
                                <th>Lớp học</th>
                                <th>Giáo viên</th>
                                <th>Trạng thái cập nhật</th>
                                <th>Kỳ đã có điểm</th>
                                <th style="text-align:center;">Tỉ lệ >= 8đ</th>
                                <th style="text-align:right;">Thao tác</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredRows.length === 0 ? `
                                <tr><td colspan="6"><div class="empty-state"><p>Không có lớp nào trong mục này</p></div></td></tr>
                            ` : filteredRows.map(r => {
                                const statusBadge = r.status === 'updated'
                                    ? `<span class="badge badge-success">✅ Đã cập nhật</span>`
                                    : r.status === 'partial'
                                        ? `<span class="badge badge-warning">⏳ Đang nhập dở</span>`
                                        : `<span class="badge badge-danger">❌ Chưa cập nhật</span>`;

                                const examsHtml = r.examTags.length > 0
                                    ? r.examTags.map(e => {
                                        const tagCls = e.count === 0 ? 'badge-danger' : (r.studentCount > 0 && e.count < r.studentCount ? 'badge-warning' : 'badge-primary');
                                        return `<span class="badge ${tagCls}" style="margin:2px 4px 2px 0;font-size:11.5px;">${e.name} (${e.count}/${r.studentCount})</span>`;
                                    }).join('')
                                    : `<span class="text-muted text-sm">Chưa có bài kiểm tra</span>`;

                                const pctText = r.stats.pct8 !== null
                                    ? `<strong style="color:${r.stats.pct8 >= 80 ? 'var(--success-500)' : r.stats.pct8 >= 50 ? 'var(--warning-500)' : 'var(--danger-500)'};">${r.stats.pct8}%</strong> <span class="text-muted text-sm">(${r.stats.count8OrAbove}/${r.stats.totalScores})</span>`
                                    : `<span class="text-muted">—</span>`;

                                const rowBg = r.status === 'missing' ? 'rgba(239,68,68,0.03)' : '';

                                return `
                                    <tr style="background:${rowBg};">
                                        <td>
                                            <strong style="cursor:pointer;color:var(--primary-500);" onclick="GradesPage.selectClass('${r.cls.id}')">${r.cls.name}</strong>
                                            <div class="text-sm text-muted">${r.studentCount} học viên</div>
                                        </td>
                                        <td class="text-sm">${r.teacherNames}</td>
                                        <td>${statusBadge}</td>
                                        <td>${examsHtml}</td>
                                        <td style="text-align:center;">${pctText}</td>
                                        <td style="text-align:right;">
                                            <button class="btn btn-sm ${r.status === 'missing' ? 'btn-primary' : 'btn-secondary'}" onclick="GradesPage.selectClass('${r.cls.id}')">
                                                ${r.status === 'missing' ? '+ Nhập điểm' : 'Xem chi tiết →'}
                                            </button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;

        area.innerHTML = summaryCardHtml + statusCardHtml;
        if (window.lucide) lucide.createIcons();

        if (overallStats.totalScores > 0) {
            drawDoughnutChart('gradeOverviewPieChart', overallStats.scoreDist);
        }
    }

    function render() {
        const area = document.getElementById('grades-area');
        if (!area) return;

        const backBtn = document.getElementById('grades-back-overview-btn');
        if (backBtn) backBtn.style.display = selectedClassId ? 'inline-flex' : 'none';

        if (!selectedClassId) {
            renderOverview();
            return;
        }

        if (grades.length === 0) {
            area.innerHTML = '<div class="card"><div class="card-body"><div class="empty-state"><h3>Chưa có bài kiểm tra</h3><p>Nhấn "Thêm điểm kiểm tra" để bắt đầu</p></div></div></div>';
            return;
        }

        const matchedExams = grades.filter(g => matchesExamFilter(g.examName, selectedExamFilter));
        const stats = computeScoreStats(matchedExams);
        const filterLabel = getExamFilterLabel(selectedExamFilter);

        let dashboardHtml = '';
        if (matchedExams.length > 0 && stats.totalScores > 0) {
            dashboardHtml = `
                <div class="card mb-6">
                    <div class="card-header">
                        <h3>📊 Thống kê chất lượng lớp (Dựa trên ${matchedExams.length} bài thuộc ${filterLabel})</h3>
                    </div>
                    <div class="card-body" style="display:flex;gap:32px;align-items:center;flex-wrap:wrap;">
                        <div style="flex:1;min-width:200px;">
                            <div style="font-size:3rem;font-weight:700;color:${stats.pct8 >= 80 ? 'var(--success-500)' : stats.pct8 >= 50 ? 'var(--warning-500)' : 'var(--danger-500)'};">${stats.pct8}%</div>
                            <div style="color:var(--text-secondary);">Tỉ lệ đạt >= 8 điểm (Ngưỡng lý tưởng)</div>
                            <div style="margin-top:16px;">
                                <div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span style="color:var(--success-500);">>= 8 điểm</span><strong>${stats.count8OrAbove} lượt</strong></div>
                                <div style="display:flex;justify-content:space-between;"><span style="color:var(--danger-500);">< 8 điểm</span><strong>${stats.countBelow8} lượt</strong></div>
                            </div>
                        </div>
                        <div style="width:250px;height:220px;position:relative;">
                            <canvas id="gradePieChart"></canvas>
                        </div>
                    </div>
                </div>
            `;
        }

        area.innerHTML = dashboardHtml + `<div class="card"><div class="table-container"><table>
            <thead><tr><th>Tên kỳ kiểm tra</th><th>Ngày</th><th>Điểm tối đa</th><th>Đã chấm</th><th>Thao tác</th></tr></thead>
            <tbody>${grades.map(g => {
                const scored = g.scores ? Object.values(g.scores).filter(v => v !== '' && v !== null && v !== undefined && !isNaN(parseFloat(v))).length : 0;
                const isTN = (g.examName || '').includes('Tại TN') || (g.examName || '').includes('Làm bài tại TN');
                const badgeClass = isTN ? 'badge-neutral' : 'badge-primary';
                
                return `<tr>
                    <td><span class="badge ${badgeClass}" style="font-size:14px;padding:4px 8px;">${g.examName || ''}</span></td>
                    <td>${DB.formatDate(g.date)}</td>
                    <td>${g.maxScore || 10}</td>
                    <td>${scored}/${students.length}</td>
                    <td><div class="table-actions">
                        <button class="btn btn-primary btn-sm" onclick="GradesPage.enterScores('${g.id}')"><i data-lucide="edit-3"></i> Nhập điểm</button>
                        ${canEdit ? `<button class="btn-icon" onclick="GradesPage.removeExam('${g.id}')"><i data-lucide="trash-2"></i></button>` : ''}
                    </div></td>
                </tr>`;
            }).join('')}</tbody>
        </table></div></div>`;
        if (window.lucide) lucide.createIcons();

        if (matchedExams.length > 0 && stats.totalScores > 0) {
            drawDoughnutChart('gradePieChart', stats.scoreDist);
        }
    }

    container.innerHTML = `
        <div class="page-header">
            <div><h1 class="page-title"><i data-lucide="bar-chart-3"></i> Quản lý Điểm số</h1></div>
            <div class="page-actions">
                ${canEdit ? `<button class="btn btn-primary" onclick="GradesPage.showAddExam()"><i data-lucide="plus"></i> Thêm điểm kiểm tra</button>` : ''}
            </div>
        </div>
        <div class="filter-bar" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <select class="select" id="grade-class-select" style="max-width:260px;" onchange="GradesPage.selectClass(this.value)">
                <option value="">📊 Tất cả lớp (Thống kê chung)</option>
                ${classes.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}
            </select>
            <select class="select" id="grade-exam-filter" style="max-width:260px;" onchange="GradesPage.changeExamFilter(this.value)">
                <option value="major" selected>🎯 Kỳ thi chính (GK1, CK1, GK2, CK2)</option>
                <option value="GK1">📝 Chỉ kỳ GK1 (Giữa kỳ 1)</option>
                <option value="CK1">📝 Chỉ kỳ CK1 (Cuối kỳ 1)</option>
                <option value="GK2">📝 Chỉ kỳ GK2 (Giữa kỳ 2)</option>
                <option value="CK2">📝 Chỉ kỳ CK2 (Cuối kỳ 2)</option>
                <option value="all">📚 Tất cả bài kiểm tra (gồm Tại TN)</option>
            </select>
            <button class="btn btn-secondary btn-sm" id="grades-back-overview-btn" style="display:none;" onclick="GradesPage.selectClass('')">
                ← Quay lại thống kê chung
            </button>
        </div>
        <div id="grades-area"></div>
    `;
    render();

    window.GradesPage = {
        async selectClass(id) {
            selectedClassId = id || '';
            const sel = document.getElementById('grade-class-select');
            if (sel) sel.value = selectedClassId;
            await loadGrades();
            render();
        },

        changeExamFilter(val) {
            selectedExamFilter = val || 'major';
            render();
        },

        setStatusFilter(val) {
            statusFilter = val || 'all';
            render();
        },

        showAddExam() {
            if (!selectedClassId) { Toast.warning('Vui lòng chọn một lớp cụ thể trước khi thêm điểm kiểm tra'); return; }
            Modal.show({
                title: 'Thêm điểm kiểm tra',
                content: `
                    <div class="form-group">
                        <label class="form-label">Tên kỳ kiểm tra *</label>
                        <select class="select" id="g-exam">
                            <option value="Làm bài tại TN">Làm bài tại TN</option>
                            <option value="GK1">GK1 (Giữa kỳ 1)</option>
                            <option value="CK1">CK1 (Cuối kỳ 1)</option>
                            <option value="GK2">GK2 (Giữa kỳ 2)</option>
                            <option value="CK2">CK2 (Cuối kỳ 2)</option>
                        </select>
                    </div>
                    <div class="form-row">
                        <div class="form-group"><label class="form-label">Ngày</label><input type="date" class="input" id="g-date" value="${DB.today()}"></div>
                        <div class="form-group"><label class="form-label">Điểm tối đa</label><input type="number" class="input" id="g-max" value="10"></div>
                    </div>
                `,
                footer: `<button class="btn btn-secondary" onclick="Modal.close()">Hủy</button><button class="btn btn-primary" onclick="GradesPage.saveExam()">Lưu</button>`
            });
        },

        async saveExam() {
            const examName = document.getElementById('g-exam').value.trim();
            if (!examName) { Toast.warning('Nhập tên bài kiểm tra'); return; }
            try {
                await DB.addGrade({ classId: selectedClassId, examName, date: document.getElementById('g-date').value || DB.today(), maxScore: parseInt(document.getElementById('g-max').value) || 10, scores: {}, comments: {} });
                Modal.close();
                Toast.success('Đã thêm bài KT');
                await loadGrades();
                render();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        enterScores(gradeId) {
            const grade = grades.find(g => g.id === gradeId);
            if (!grade) return;
            const scores = grade.scores || {};
            const comments = grade.comments || {};
            const maxScore = grade.maxScore || 10;

            Modal.show({
                title: `Nhập điểm: ${grade.examName}`,
                size: 'lg',
                content: `
                    <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px;">Điểm tối đa: <strong>${maxScore}</strong>. Bắt buộc nhận xét nếu có nhập điểm.</p>
                    <div class="table-container" style="max-height:50vh;overflow-y:auto;">
                        <table>
                            <thead><tr><th>Họ tên</th><th style="width:90px;">Điểm</th><th>Nhận xét</th></tr></thead>
                            <tbody>${students.map((s) => {
                                const score = scores[s.id] !== undefined ? scores[s.id] : '';
                                const comment = comments[s.id] || '';
                                const colorClass = score !== '' ? (score >= maxScore * 0.8 ? 'grade-high' : score >= maxScore * 0.5 ? 'grade-mid' : 'grade-low') : '';
                                return `<tr>
                                    <td>${s.name}</td>
                                    <td><input type="number" class="input grade-input ${colorClass}" data-sid="${s.id}" data-type="score" value="${score}" min="0" max="${maxScore}" step="0.5" oninput="GradesPage.colorScore(this, ${maxScore})"></td>
                                    <td><input type="text" class="input" data-sid="${s.id}" data-type="comment" value="${comment}" placeholder="Nhận xét (Bắt buộc)"></td>
                                </tr>`;
                            }).join('')}</tbody>
                        </table>
                    </div>
                `,
                footer: `<button class="btn btn-secondary" onclick="Modal.close()">Hủy</button><button class="btn btn-primary" onclick="GradesPage.saveScores('${gradeId}')">💾 Lưu điểm</button>`
            });
        },

        colorScore(input, maxScore) {
            const val = parseFloat(input.value);
            input.classList.remove('grade-high', 'grade-mid', 'grade-low');
            if (isNaN(val)) return;
            if (val >= maxScore * 0.8) input.classList.add('grade-high');
            else if (val >= maxScore * 0.5) input.classList.add('grade-mid');
            else input.classList.add('grade-low');
        },

        async saveScores(gradeId) {
            const scoreInputs = document.querySelectorAll('.grade-input[data-type="score"]');
            const scores = {};
            const comments = {};
            let hasError = false;

            scoreInputs.forEach(inp => {
                const sid = inp.dataset.sid;
                const scoreVal = inp.value.trim();
                const commentInput = document.querySelector(`input[data-type="comment"][data-sid="${sid}"]`);
                const commentVal = commentInput ? commentInput.value.trim() : '';

                if (scoreVal !== '') {
                    if (commentVal === '') {
                        commentInput.style.borderColor = 'var(--danger-500)';
                        hasError = true;
                    } else {
                        if(commentInput) commentInput.style.borderColor = '';
                        scores[sid] = parseFloat(scoreVal);
                        comments[sid] = commentVal;
                    }
                } else {
                    if(commentInput) commentInput.style.borderColor = '';
                }
            });

            if (hasError) {
                Toast.error('Lỗi nhập liệu', 'Vui lòng điền nhận xét cho những học viên có điểm.');
                return;
            }

            try {
                await DB.updateGrade(gradeId, { scores, comments });
                Modal.close();
                Toast.success('Đã lưu điểm');
                await loadGrades();
                render();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        removeExam(id) {
            Modal.confirm({ title: 'Xóa bài KT', message: 'Xóa bài kiểm tra và tất cả điểm?', confirmText: 'Xóa', danger: true });
            Modal.bindConfirm(async () => { await DB.deleteGrade(id); Toast.success('Đã xóa'); await loadGrades(); render(); });
        }
    };
});
