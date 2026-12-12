// ============================================
// SCHEDULE PAGE - 30min slots + Drag & Drop + Multi-add
// ============================================

Router.register('schedule', async (container) => {
    const canEdit = Auth.hasAnyRole('owner', 'admin', 'staff', 'teacher');
    let classes = [], schedules = [], scheduleExceptions = [];
    try {
        classes = await DB.getClasses();
        schedules = await DB.getSchedules();
        scheduleExceptions = await DB.getScheduleExceptions();
    } catch(e) { console.warn(e); }



    let filterClassId = '';

    // Time slots: 7:00 - 20:30, every 30 min
    const timeSlots = [];
    for (let h = 7; h <= 20; h++) {
        timeSlots.push(`${String(h).padStart(2,'0')}:00`);
        if (h < 20 || (h === 20 && true)) {
            timeSlots.push(`${String(h).padStart(2,'0')}:30`);
        }
    }
    // Results in 7:00, 7:30, 8:00, ..., 20:00, 20:30

    const dayNames = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN'];

    function getClassName(id) { return (classes.find(c => c.id === id) || {}).name || '?'; }

    function formatLocalDateStr(dateObj) {
        const y = dateObj.getFullYear();
        const m = String(dateObj.getMonth() + 1).padStart(2, '0');
        const d = String(dateObj.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function addDaysLocalStr(dateStr, days) {
        const [y, m, d] = dateStr.split('-').map(Number);
        const dt = new Date(y, m - 1, d + days);
        return formatLocalDateStr(dt);
    }

    // First actual calendar date >= fromDateStr matching dbDayOfWeek (2=Mon..7=Sat, 8=Sun)
    function getFirstOccurrenceDate(fromDateStr, dbDayOfWeek) {
        const base = fromDateStr || formatLocalDateStr(new Date());
        const [y, m, d] = base.split('-').map(Number);
        for (let offset = 0; offset < 7; offset++) {
            const candidate = new Date(y, m - 1, d + offset);
            let cDbDay = candidate.getDay() + 1;
            if (cDbDay === 1) cDbDay = 8;
            if (cDbDay === dbDayOfWeek) return formatLocalDateStr(candidate);
        }
        return base;
    }

    function isRecurringScheduleActiveFrom(s, firstOccDate, currentClasses) {
        if (s.specificDate) return false;
        const c = currentClasses.find(x => x.id === s.classId);
        // Ignore orphan schedules of deleted classes or inactive classes
        if (!c || c.status === 'inactive') return false;
        if (c.endDate && c.endDate < firstOccDate) return false;
        // Ignore schedules that already ended before the new schedule's first occurrence
        if (s.endDate && s.endDate < firstOccDate) return false;
        return true;
    }

    function formatConflictDetail(conflict) {
        const clsName = getClassName(conflict.classId);
        const dayLabel = dayNames[(conflict.dayOfWeek || 2) - 2] || `Thứ ${conflict.dayOfWeek}`;
        const sStart = conflict.startDate || conflict.effectiveFrom;
        const rangeParts = [];
        if (sStart) rangeParts.push(`từ ${DB.formatDate ? DB.formatDate(sStart) : sStart}`);
        if (conflict.endDate) rangeParts.push(`đến ${DB.formatDate ? DB.formatDate(conflict.endDate) : conflict.endDate}`);
        const rangeText = rangeParts.length > 0 ? ` (${rangeParts.join(' ')})` : '';
        return `<strong>${clsName}</strong> — ${dayLabel}, ${conflict.startTime} → ${conflict.endTime} tại phòng <strong>${conflict.room}</strong>${rangeText}`;
    }

    function showRoomConflictModal(conflicts, onDeleteOldAndSave, onForceSave) {
        const uniqueConflicts = [];
        const seenIds = new Set();
        conflicts.forEach(c => {
            if (c && c.id && !seenIds.has(c.id)) {
                seenIds.add(c.id);
                uniqueConflicts.push(c);
            }
        });

        const listHtml = uniqueConflicts.map(c => `<li style="margin-bottom:6px;">${formatConflictDetail(c)}</li>`).join('');
        Modal.show({
            title: '⚠️ Phát hiện lịch cũ đang trùng phòng',
            content: `
                <p style="font-size:14px;color:var(--text-secondary);margin-bottom:10px;">
                    Trong hệ thống đang còn lưu lịch định kỳ trùng khung giờ và phòng học:
                </p>
                <ul style="padding-left:18px;margin-bottom:14px;font-size:13.5px;color:var(--text-primary);background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.25);border-radius:8px;padding:10px 12px 6px 26px;">
                    ${listHtml}
                </ul>
                <p style="font-size:13px;color:var(--text-muted);">
                    Nếu đây là lịch cũ bạn đã bỏ hoặc không còn dùng, nhấn <strong>"Xóa lịch cũ & Lưu mới"</strong> để xóa sạch khỏi bộ nhớ và lưu ngay lịch mới.
                </p>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Hủy / Đổi lại</button>
                <button class="btn btn-warning" id="conflict-force-btn">Vẫn lưu trùng</button>
                <button class="btn btn-danger" id="conflict-replace-btn">🗑️ Xóa lịch cũ & Lưu mới</button>
            `
        });

        const replaceBtn = document.getElementById('conflict-replace-btn');
        if (replaceBtn) {
            replaceBtn.onclick = async () => {
                replaceBtn.disabled = true;
                replaceBtn.textContent = 'Đang xử lý...';
                try {
                    for (const c of uniqueConflicts) {
                        await DB.deleteSchedule(c.id);
                    }
                    await onDeleteOldAndSave();
                } catch (e) {
                    replaceBtn.disabled = false;
                    replaceBtn.textContent = '🗑️ Xóa lịch cũ & Lưu mới';
                    Toast.error('Lỗi', e.message);
                }
            };
        }

        const forceBtn = document.getElementById('conflict-force-btn');
        if (forceBtn) {
            forceBtn.onclick = async () => {
                forceBtn.disabled = true;
                forceBtn.textContent = 'Đang lưu...';
                try {
                    await onForceSave();
                } catch (e) {
                    forceBtn.disabled = false;
                    forceBtn.textContent = 'Vẫn lưu trùng';
                    Toast.error('Lỗi', e.message);
                }
            };
        }
    }

    function timeToSlot(time) {
        return timeSlots.indexOf(time);
    }

    function getSlotLabel(i) {
        if (i < timeSlots.length - 1) return `${timeSlots[i]} - ${timeSlots[i+1]}`;
        return `${timeSlots[i]} - 21:00`;
    }

    function getScheduleAtSlot(day, time) {
        return schedules.filter(s => {
            if (filterClassId && s.classId !== filterClassId) return false;
            if (s.dayOfWeek !== day) return false;
            return s.startTime === time;
        });
    }

    function getScheduleSpan(sch) {
        const startIdx = timeToSlot(sch.startTime);
        const endIdx = timeToSlot(sch.endTime);
        return Math.max(1, endIdx - startIdx);
    }

    // Room-based unified colors & fixed horizontal order (left -> right):
    // 0: Phòng trệt - Đỏ (#ef4444)
    // 1: P.T1       - Vàng (#f59e0b)
    // 2: P.T2       - Xanh lá (#10b981)
    // 3: P.ST       - Cyan như hình 2 (#06b6d4)
    // 4: Online     - Xanh dương (#2563eb)
    function getRoomIndex(room, classId) {
        let r = room;
        if (!r && classId) {
            const c = classes.find(x => x.id === classId);
            if (c && c.room) r = c.room;
        }
        if (!r && classId) {
            const cName = getClassName(classId).toLowerCase();
            if (cName.includes('online') || cName.includes('trực tuyến')) return 4;
        }
        if (!r) return 0;
        const norm = r.trim().toLowerCase();
        if (norm.includes('trệt')) return 0;
        if (norm.includes('t1')) return 1;
        if (norm.includes('t2')) return 2;
        if (norm.includes('st') || norm.includes('sân thượng')) return 3;
        if (norm.includes('online') || norm.includes('trực tuyến')) return 4;
        return 0;
    }

    function getRoomColor(room, classId) {
        let r = room;
        if (!r && classId) {
            const c = classes.find(x => x.id === classId);
            if (c && c.room) r = c.room;
        }
        if (!r && classId) {
            const cName = getClassName(classId).toLowerCase();
            if (cName.includes('online') || cName.includes('trực tuyến')) return '#2563eb';
        }
        if (!r) return '#64748b'; // Mặc định nếu chưa gán phòng
        const norm = r.trim().toLowerCase();
        if (norm.includes('trệt')) return '#ef4444'; // Đỏ (Phòng trệt)
        if (norm.includes('t1')) return '#f59e0b';   // Vàng (P.T1)
        if (norm.includes('t2')) return '#10b981';   // Xanh lá (P.T2)
        if (norm.includes('st') || norm.includes('sân thượng')) return '#06b6d4'; // Cyan (P.ST như hình 2)
        if (norm.includes('online') || norm.includes('trực tuyến')) return '#2563eb'; // Xanh dương (Online)
        return '#64748b';
    }

    function getClassColor(classId, room = null) {
        return getRoomColor(room, classId);
    }

    // Anchor week: 2024-01-01 (Monday) to 2024-01-07 (Sunday)
    function getAnchorDate(dayOfWeek) {
        const dayMap = {
            2: '2024-01-01',
            3: '2024-01-02',
            4: '2024-01-03',
            5: '2024-01-04',
            6: '2024-01-05',
            7: '2024-01-06',
            8: '2024-01-07'
        };
        return dayMap[dayOfWeek] || '2024-01-01';
    }

    function render() {
        const grid = document.getElementById('schedule-grid');
        if (!grid) return;

        grid.style.height = 'calc(100vh - 200px)';
        grid.style.minHeight = '600px';
        grid.style.background = 'var(--bg-card)';
        grid.style.borderRadius = 'var(--radius-lg)';
        grid.style.padding = 'var(--space-4)';
        grid.style.boxShadow = 'var(--shadow-sm)';

        if (window.calendar) {
            window.calendar.destroy();
        }

        const isMobile = window.innerWidth <= 768;

        window.calendar = new FullCalendar.Calendar(grid, {
            initialView: isMobile ? 'listWeek' : 'timeGridWeek',
            initialDate: new Date(), // Current date
            firstDay: 1, // Start on Monday
            headerToolbar: {
                left: 'prev,next today',
                center: 'title',
                right: isMobile ? 'listWeek,listMonth' : 'dayGridMonth,timeGridWeek'
            },
            buttonText: {
                today: 'Hôm nay',
                month: 'Tháng',
                week: 'Tuần',
                listWeek: 'DS Tuần',
                listMonth: 'DS Tháng'
            },
            allDaySlot: false,
            slotMinTime: '07:00:00',
            slotMaxTime: '21:30:00',
            locale: 'vi',
            editable: canEdit,
            eventOverlap: true,
            slotEventOverlap: false,
            eventOrder: 'roomOrder,start,title',
            eventDidMount: function(info) {
                const laneIdx = info.event.extendedProps?.roomOrder;
                const totalLanes = info.event.extendedProps?.totalLanes || 4;
                if (typeof laneIdx === 'number' && laneIdx >= 0 && laneIdx < totalLanes) {
                    const laneWidth = 100 / totalLanes;
                    const leftPct = laneIdx * laneWidth;
                    const rightPct = (totalLanes - 1 - laneIdx) * laneWidth;
                    const harness = info.el.closest('.fc-timegrid-event-harness');
                    if (harness) {
                        harness.classList.remove(
                            'room-lane-harness-0',
                            'room-lane-harness-1',
                            'room-lane-harness-2',
                            'room-lane-harness-3',
                            'room-lane-harness-4',
                            'harness-lanes-4',
                            'harness-lanes-5'
                        );
                        harness.classList.add(`room-lane-harness-${laneIdx}`, `harness-lanes-${totalLanes}`);
                        harness.style.setProperty('left', `${leftPct}%`, 'important');
                        harness.style.setProperty('right', `${rightPct}%`, 'important');
                    }
                    const col = info.el.closest('.fc-timegrid-col');
                    if (col && totalLanes === 5) {
                        col.classList.add('has-online-lane');
                    }
                }
                if (info.event.title) {
                    info.el.setAttribute('title', `${info.timeText ? info.timeText + ' - ' : ''}${info.event.title}`);
                }
            },
            eventContent: function(arg) {
                const title = arg.event.title;
                const timeText = arg.timeText;
                let html = `
                    <div class="fc-event-main-frame" style="position:relative;width:100%;height:100%;">
                        <div class="fc-event-time">${timeText}</div>
                        <div class="fc-event-title-container">
                            <div class="fc-event-title fc-sticky">${title}</div>
                        </div>
                `;
                if (canEdit) {
                    html += `
                        <button class="event-delete-btn" style="position:absolute;top:2px;right:2px;background:rgba(0,0,0,0.15);border:none;border-radius:4px;color:inherit;cursor:pointer;padding:2px;display:flex;align-items:center;justify-content:center;transition:background 0.2s;" onmouseover="this.style.background='rgba(0,0,0,0.3)'" onmouseout="this.style.background='rgba(0,0,0,0.15)'" onclick="event.stopPropagation(); SchedulePage.removeSchedule('${arg.event.groupId}', ${arg.event.extendedProps.isException ? `'${arg.event.extendedProps.exceptionId}'` : 'null'}, '${arg.event.extendedProps.occurrenceDate || ''}', ${arg.event.extendedProps.isOneOff ? 'true' : 'false'})" title="Xóa lịch này">
                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                        </button>
                    `;
                }
                html += `</div>`;
                return { html: html };
            },
            events: function(info, successCallback, failureCallback) {
                const start = info.start;
                const end = info.end;
                const startStr = start.toISOString().split('T')[0];
                const endStr = end.toISOString().split('T')[0];
                
                let expandedEvents = [];
                const filtered = schedules.filter(s => {
                    if (filterClassId && s.classId !== filterClassId) return false;
                    return true;
                });

                // Generate recurring events (without specificDate)
                for (let d = new Date(start.getTime()); d < end; d.setDate(d.getDate() + 1)) {
                    let dbDay = d.getDay() + 1;
                    if (dbDay === 1) dbDay = 8; // Sunday

                    const year = d.getFullYear();
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    const dateStr = `${year}-${month}-${day}`;
                    
                    const dayEvents = filtered.filter(s => !s.specificDate && s.dayOfWeek === dbDay);
                    
                    dayEvents.forEach(s => {
                        const c = classes.find(x => x.id === s.classId);
                        if (!c || c.status === 'inactive') return; // Skip deleted or inactive classes
                        if (c.startDate && dateStr < c.startDate) return; // Skip if before class start date
                        if (c.endDate && dateStr > c.endDate) return;

                        // Check schedule-level start/effective and end boundaries
                        const sStart = s.startDate || s.effectiveFrom;
                        if (sStart && dateStr < sStart) return;
                        if (s.endDate && dateStr > s.endDate) return;

                        const exception = scheduleExceptions.find(ex => ex.scheduleId === s.id && ex.originalDate === dateStr);
                        if (exception) return; // Skip if exception exists
                        
                        const color = getClassColor(s.classId, s.room);
                        const roomOrder = getRoomIndex(s.room, s.classId);
                        expandedEvents.push({
                            id: s.id + '_' + dateStr,
                            groupId: s.id,
                            title: getClassName(s.classId) + (s.room ? ` (📍 ${s.room})` : ''),
                            start: `${dateStr}T${s.startTime}:00`,
                            end: `${dateStr}T${s.endTime}:00`,
                            backgroundColor: color,
                            borderColor: color,
                            roomOrder: roomOrder,
                            classNames: [`room-lane-${roomOrder}`],
                            extendedProps: { ...s, roomOrder, occurrenceDate: dateStr, isException: false, isOneOff: false }
                        });
                    });
                }

                // Generate one-off events (with specificDate)
                const oneOffEvents = filtered.filter(s => s.specificDate);
                oneOffEvents.forEach(s => {
                    const c = classes.find(x => x.id === s.classId);
                    if (!c || c.status === 'inactive') return;
                    if (s.specificDate >= startStr && s.specificDate <= endStr) {
                        const color = getClassColor(s.classId, s.room);
                        const roomOrder = getRoomIndex(s.room, s.classId);
                        const tag = s.note ? `[${s.note}] ` : '[Buổi lẻ] ';
                        expandedEvents.push({
                            id: s.id + '_' + s.specificDate,
                            groupId: s.id,
                            title: tag + getClassName(s.classId) + (s.room ? ` (📍 ${s.room})` : ''),
                            start: `${s.specificDate}T${s.startTime}:00`,
                            end: `${s.specificDate}T${s.endTime}:00`,
                            backgroundColor: color,
                            borderColor: color,
                            roomOrder: roomOrder,
                            classNames: [`room-lane-${roomOrder}`],
                            extendedProps: { ...s, roomOrder, occurrenceDate: s.specificDate, isException: false, isOneOff: true }
                        });
                    }
                });
                
                // Add exceptions (Dời bù)
                scheduleExceptions.forEach(ex => {
                    if (ex.newDate) {
                        const d = new Date(ex.newDate);
                        if (d >= start && d < end) {
                            const originalSch = schedules.find(s => s.id === ex.scheduleId);
                            const origCls = originalSch ? classes.find(x => x.id === originalSch.classId) : null;
                            if (originalSch && origCls && origCls.status !== 'inactive' && (!filterClassId || originalSch.classId === filterClassId)) {
                                const exRoom = ex.newRoom || (originalSch ? originalSch.room : '');
                                const color = getClassColor(originalSch.classId, exRoom);
                                const roomOrder = getRoomIndex(exRoom, originalSch.classId);
                                expandedEvents.push({
                                    id: 'ex_' + ex.id,
                                    groupId: originalSch.id,
                                    title: '(Bù) ' + getClassName(originalSch.classId) + (ex.newRoom ? ` (📍 ${ex.newRoom})` : (originalSch.room ? ` (📍 ${originalSch.room})` : '')),
                                    start: `${ex.newDate}T${ex.newStartTime}:00`,
                                    end: `${ex.newDate}T${ex.newEndTime}:00`,
                                    backgroundColor: 'transparent',
                                    borderColor: color,
                                    textColor: color,
                                    roomOrder: roomOrder,
                                    classNames: ['dashed-border', `room-lane-${roomOrder}`],
                                    extendedProps: { ...originalSch, roomOrder, exceptionId: ex.id, isException: true }
                                });
                            }
                        }
                    }
                });
                
                // Determine which dates have at least one Online class (roomOrder === 4)
                // Days without Online classes use 4 lanes (25% each: Trệt, P.T1, P.T2, P.ST)
                // Days with Online classes use 5 lanes (20% each: Trệt, P.T1, P.T2, P.ST, Online)
                const datesWithOnline = new Set(
                    expandedEvents
                        .filter(ev => ev.roomOrder === 4)
                        .map(ev => ev.start.substring(0, 10))
                );

                expandedEvents.forEach(ev => {
                    const dateKey = ev.start.substring(0, 10);
                    const totalLanes = datesWithOnline.has(dateKey) ? 5 : 4;
                    ev.extendedProps.totalLanes = totalLanes;
                    ev.classNames = [...(ev.classNames || []), `lanes-${totalLanes}`];
                });

                requestAnimationFrame(() => {
                    document.querySelectorAll('.fc-timegrid-col[data-date]').forEach(col => {
                        const dKey = col.getAttribute('data-date');
                        if (dKey && datesWithOnline.has(dKey)) {
                            col.classList.add('has-online-lane');
                        } else {
                            col.classList.remove('has-online-lane');
                        }
                    });
                });

                successCallback(expandedEvents);
            },
            eventDrop: async function(info) {
                if (!canEdit) { info.revert(); return; }
                const ev = info.event;
                const newStart = ev.start;
                const newEnd = ev.end || new Date(newStart.getTime() + 90 * 60000);
                
                let dayOfWeek = newStart.getDay() + 1;
                if (dayOfWeek === 1) dayOfWeek = 8;
                
                const startTime = newStart.toTimeString().substring(0, 5);
                const endTime = newEnd.toTimeString().substring(0, 5);
                
                const newDateStr = formatLocalDateStr(newStart);
                const isException = ev.extendedProps.isException;

                Modal.confirm({
                    title: 'Tùy chọn dời lịch',
                    message: 'Bạn muốn dời lịch cố định hàng tuần, hay chỉ dời lịch bù cho đúng buổi này?',
                    confirmText: 'Chỉ dời buổi này (Bù)',
                    middleBtnText: 'Dời lịch cố định',
                    cancelText: 'Hủy'
                });

                // Bắt sự kiện Cancel
                const modal = document.getElementById('active-modal');
                if (modal) {
                    const cancelBtn = modal.querySelector('.btn-secondary[onclick="Modal.close()"]');
                    const closeIcon = modal.querySelector('.btn-icon');
                    const revertFn = () => { info.revert(); Modal.close(); };
                    if (cancelBtn) cancelBtn.onclick = revertFn;
                    if (closeIcon) closeIcon.onclick = revertFn;
                }

                // Nút giữa: Dời cố định từ ngày chỉ định
                Modal.bindMiddle(async () => {
                    try {
                        if (isException) {
                            await DB.deleteScheduleException(ev.extendedProps.exceptionId);
                            scheduleExceptions = scheduleExceptions.filter(e => e.id !== ev.extendedProps.exceptionId);
                        }

                        const sch = schedules.find(s => s.id === ev.groupId);
                        if (sch) {
                            const prevDayStr = addDaysLocalStr(newDateStr, -1);

                            if (sch.startDate && newDateStr <= sch.startDate) {
                                await DB.updateSchedule(ev.groupId, {
                                    dayOfWeek: dayOfWeek,
                                    startTime: startTime,
                                    endTime: endTime,
                                    startDate: newDateStr
                                });
                            } else {
                                await DB.updateSchedule(ev.groupId, { endDate: prevDayStr });
                                await DB.addSchedule({
                                    classId: sch.classId,
                                    dayOfWeek: dayOfWeek,
                                    startTime: startTime,
                                    endTime: endTime,
                                    room: sch.room || '',
                                    startDate: newDateStr
                                });
                            }
                        }
                        schedules = await DB.getSchedules();
                        Toast.success('Đã cập nhật lịch cố định từ ngày ' + newDateStr);
                        render();
                    } catch(e) {
                        info.revert();
                        throw e;
                    }
                });

                // Nút xác nhận: Dời bù
                Modal.bindConfirm(async () => {
                    try {
                        if (isException) {
                            await DB.updateScheduleException(ev.extendedProps.exceptionId, {
                                newDate: newDateStr,
                                newStartTime: startTime,
                                newEndTime: endTime
                            });
                            const ex = scheduleExceptions.find(e => e.id === ev.extendedProps.exceptionId);
                            if (ex) {
                                ex.newDate = newDateStr;
                                ex.newStartTime = startTime;
                                ex.newEndTime = endTime;
                            }
                        } else {
                            const originalDate = ev.extendedProps.occurrenceDate;
                            const originalSch = schedules.find(s => s.id === ev.groupId);
                            const newEx = await DB.addScheduleException({
                                scheduleId: ev.groupId,
                                originalDate: originalDate,
                                newDate: newDateStr,
                                newStartTime: startTime,
                                newEndTime: endTime,
                                newRoom: originalSch.room || ''
                            });
                            scheduleExceptions.push(newEx);
                        }
                        Toast.success('Đã dời lịch bù thành công');
                        window.calendar.refetchEvents();
                    } catch(e) {
                        info.revert();
                        throw e;
                    }
                });
            },
            eventResize: async function(info) {
                if (!canEdit) { info.revert(); return; }
                const newStart = info.event.start;
                const newEnd = info.event.end;
                
                const startTime = newStart.toTimeString().substring(0, 5);
                const endTime = newEnd.toTimeString().substring(0, 5);
                
                try {
                    await DB.updateSchedule(info.event.groupId, {
                        startTime: startTime,
                        endTime: endTime
                    });
                    
                    const sch = schedules.find(s => s.id === info.event.groupId);
                    if (sch) {
                        sch.startTime = startTime;
                        sch.endTime = endTime;
                    }
                    Toast.success('Đã cập nhật giờ học');
                } catch(e) {
                    info.revert();
                    Toast.error('Lỗi', e.message);
                }
            },
            eventClick: function(info) {
                if(canEdit) SchedulePage.editSchedule(info.event.groupId);
            }
        });

        window.calendar.render();
    }

    container.innerHTML = `
        <div class="page-header">
            <div><h1 class="page-title"><i data-lucide="calendar"></i> Thời khóa biểu</h1></div>
            <div class="page-actions">
                ${canEdit ? `<button class="btn btn-primary" onclick="SchedulePage.showAddSchedule()"><i data-lucide="plus"></i> Thêm lịch học</button>` : ''}
            </div>
        </div>
        <div class="filter-bar" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:8px;">
                <select class="select" style="max-width:220px;" onchange="SchedulePage.filterClass(this.value)">
                    <option value="">Tất cả lớp</option>
                    ${classes.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}
                </select>
            </div>
            <div class="schedule-legend" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:var(--bg-glass, rgba(255,255,255,0.7));border:1px solid var(--border-color);border-radius:8px;padding:6px 14px;font-size:12px;">
                <span style="font-weight:600;color:var(--text-secondary);display:flex;align-items:center;gap:4px;">
                    Chú thích phòng:
                </span>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="display:inline-block;width:20px;height:12px;background:#ef4444;border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
                    <span style="color:var(--text-primary);font-weight:500;">Phòng trệt</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="display:inline-block;width:20px;height:12px;background:#f59e0b;border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
                    <span style="color:var(--text-primary);font-weight:500;">P.T1</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="display:inline-block;width:20px;height:12px;background:#10b981;border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
                    <span style="color:var(--text-primary);font-weight:500;">P.T2</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="display:inline-block;width:20px;height:12px;background:#06b6d4;border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
                    <span style="color:var(--text-primary);font-weight:500;">P.ST</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="display:inline-block;width:20px;height:12px;background:#2563eb;border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
                    <span style="color:var(--text-primary);font-weight:500;">Online</span>
                </div>
            </div>
        </div>
        <div id="schedule-grid" class="schedule-wrapper"></div>
    `;
    render();

    window.SchedulePage = {
        filterClass(id) { filterClassId = id; render(); },

        async executeRecovery() {
            try {
                const data = window.__recoveryData;
                if (!data || data.length === 0) { Toast.error('Không có dữ liệu'); return; }
                
                // Read values from the modal form
                const toAdd = [];
                data.forEach((r, i) => {
                    const dayEl = document.querySelector(`.rec-day[data-idx="${i}"]`);
                    const startEl = document.querySelector(`.rec-start[data-idx="${i}"]`);
                    const endEl = document.querySelector(`.rec-end[data-idx="${i}"]`);
                    const roomEl = document.querySelector(`.rec-room[data-idx="${i}"]`);
                    
                    toAdd.push({
                        classId: r.classId,
                        dayOfWeek: parseInt(dayEl ? dayEl.value : r.dayOfWeek),
                        startTime: startEl ? startEl.value : r.startTime,
                        endTime: endEl ? endEl.value : r.endTime,
                        room: roomEl ? roomEl.value : r.room
                    });
                });
                
                await DB.addSchedulesBatch(toAdd);
                Modal.close();
                schedules = await DB.getSchedules();
                render();
                Toast.success(`Đã phục hồi ${toAdd.length} lịch học!`, 'Lịch học đã được khôi phục từ dữ liệu điểm danh.');
            } catch(e) {
                Toast.error('Lỗi phục hồi', e.message);
            }
        },

        autoSetEnd(rowIdx) {
            const startInput = document.getElementById(`sa-start-${rowIdx}`);
            const endInput = document.getElementById(`sa-end-${rowIdx}`);
            if (!startInput || !endInput || !startInput.value) return;
            const [h, m] = startInput.value.split(':').map(Number);
            let date = new Date(2000, 0, 1, h, m);
            date.setMinutes(date.getMinutes() + 90);
            const newH = String(date.getHours()).padStart(2, '0');
            const newM = String(date.getMinutes()).padStart(2, '0');
            endInput.value = `${newH}:${newM}`;
        },

        // === ADD SCHEDULE (one-off / recurring) ===
        _schedRows: 1,
        _addMode: 'one-off',
        _preselectClassId: '',

        showAddSchedule(preselectClassId = '', mode = 'one-off') {
            this._addMode = mode;
            this._preselectClassId = preselectClassId;
            this._schedRows = 1;
            this._renderAddModal();
        },

        switchAddMode(mode) {
            this._addMode = mode;
            this._renderAddModal();
        },

        _renderAddModal() {
            const isOneOff = this._addMode === 'one-off';
            const preselectClassId = this._preselectClassId || '';
            
            const content = `
                <div style="display:flex;gap:8px;margin-bottom:16px;background:var(--bg-card);border:1px solid var(--border-color);padding:4px;border-radius:10px;">
                    <button type="button" class="btn btn-sm" style="flex:1;border-radius:8px;font-weight:600;${isOneOff ? 'background:var(--primary);color:#fff;' : 'background:transparent;color:var(--text-muted);border:none;'}" onclick="SchedulePage.switchAddMode('one-off')">
                        📅 Thêm 1 buổi học lẻ
                    </button>
                    <button type="button" class="btn btn-sm" style="flex:1;border-radius:8px;font-weight:600;${!isOneOff ? 'background:var(--primary);color:#fff;' : 'background:transparent;color:var(--text-muted);border:none;'}" onclick="SchedulePage.switchAddMode('recurring')">
                        🔄 Lịch định kỳ hàng tuần
                    </button>
                </div>
                ${isOneOff ? this._buildOneOffContent(preselectClassId) : this._buildAddContent(preselectClassId)}
            `;

            const footer = isOneOff ? `
                <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                <button class="btn btn-primary" onclick="SchedulePage.saveOneOffSchedule()">💾 Lưu buổi học</button>
            ` : `
                <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                <button class="btn btn-primary" onclick="SchedulePage.saveNewSchedules()">💾 Lưu lịch định kỳ</button>
            `;

            Modal.show({
                title: isOneOff ? 'Thêm 1 buổi học (Lẻ / Bù / Tăng cường)' : 'Thêm lịch học định kỳ hàng tuần',
                size: isOneOff ? 'md' : 'lg',
                content: content,
                footer: footer
            });

            if (window.lucide) lucide.createIcons();
        },

        _buildOneOffContent(preselectClassId) {
            return `
                <div class="form-group"><label class="form-label">Lớp học *</label>
                    <select class="select" id="so-class">
                        <option value="">-- Chọn lớp học --</option>
                        ${classes.map(c => `<option value="${c.id}" ${c.id === preselectClassId ? 'selected' : ''}>${c.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-row">
                    <div class="form-group"><label class="form-label">Ngày học *</label>
                        <input type="date" class="input" id="so-date" value="${DB.today()}">
                    </div>
                    <div class="form-group"><label class="form-label">Phòng học</label>
                        <select class="select" id="so-room">
                            <option value="">Chọn phòng</option>
                            <option value="Trệt">Trệt</option>
                            <option value="P.T1">P.T1</option>
                            <option value="P.T2">P.T2</option>
                            <option value="P.ST">P.ST</option>
                            <option value="Online">Online</option>
                        </select>
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group"><label class="form-label">Bắt đầu *</label>
                        <input type="time" class="input" id="so-start" value="17:30" onchange="SchedulePage.autoSetEndOneOff()">
                    </div>
                    <div class="form-group"><label class="form-label">Kết thúc *</label>
                        <input type="time" class="input" id="so-end" value="19:00">
                    </div>
                </div>
                <div class="form-group"><label class="form-label">Phân loại / Ghi chú</label>
                    <input type="text" class="input" id="so-note" placeholder="VD: Buổi bù, Buổi tăng cường, Học thử..." value="Buổi lẻ">
                </div>
            `;
        },

        autoSetEndOneOff() {
            const startInput = document.getElementById('so-start');
            const endInput = document.getElementById('so-end');
            if (!startInput || !endInput || !startInput.value) return;
            const [h, m] = startInput.value.split(':').map(Number);
            let date = new Date(2000, 0, 1, h, m);
            date.setMinutes(date.getMinutes() + 90);
            const newH = String(date.getHours()).padStart(2, '0');
            const newM = String(date.getMinutes()).padStart(2, '0');
            endInput.value = `${newH}:${newM}`;
        },

        async saveOneOffSchedule() {
            const classId = document.getElementById('so-class').value;
            const dateStr = document.getElementById('so-date').value;
            const startTime = document.getElementById('so-start').value;
            const endTime = document.getElementById('so-end').value;
            const room = document.getElementById('so-room').value;
            const note = document.getElementById('so-note').value;

            if (!classId) { Toast.warning('Chọn lớp', 'Vui lòng chọn lớp học'); return; }
            if (!dateStr) { Toast.warning('Chọn ngày', 'Vui lòng chọn ngày học'); return; }
            if (!startTime || !endTime) { Toast.warning('Chọn giờ', 'Vui lòng nhập giờ bắt đầu và kết thúc'); return; }
            if (startTime >= endTime) { Toast.warning('Giờ không hợp lệ', 'Giờ bắt đầu phải trước giờ kết thúc'); return; }

            const [y, m, d] = dateStr.split('-').map(Number);
            const dateObj = new Date(y, m - 1, d);
            const jsDay = dateObj.getDay();
            const dayOfWeek = jsDay === 0 ? 8 : jsDay + 1;

            const executeSave = async () => {
                try {
                    await DB.addSchedule({
                        classId,
                        specificDate: dateStr,
                        dayOfWeek,
                        startTime,
                        endTime,
                        room: room || '',
                        note: note || 'Buổi lẻ',
                        isOneOff: true
                    });

                    Modal.close();
                    Toast.success('Đã thêm 1 buổi học thành công');
                    schedules = await DB.getSchedules();
                    scheduleExceptions = await DB.getScheduleExceptions();
                    render();
                } catch(e) {
                    Toast.error('Lỗi', e.message);
                }
            };

            try {
                if (room && room !== 'Online') {
                    const allDB = await DB.getSchedules();
                    const currentClasses = await DB.getClasses();
                    const currentExceptions = await DB.getScheduleExceptions();

                    // 1. Check one-off schedules on dateStr
                    let conflictInfo = null;
                    const oneOffConflict = allDB.find(s => {
                        if (!s.specificDate || s.specificDate !== dateStr) return false;
                        if (s.room !== room) return false;
                        const c = currentClasses.find(x => x.id === s.classId);
                        if (!c || c.status === 'inactive') return false;
                        return startTime < s.endTime && endTime > s.startTime;
                    });
                    if (oneOffConflict) {
                        conflictInfo = `lớp ${getClassName(oneOffConflict.classId)} (${oneOffConflict.startTime} - ${oneOffConflict.endTime})`;
                    }

                    // 2. Check recurring schedules (only if active on dateStr)
                    if (!conflictInfo) {
                        const recurringConflict = allDB.find(s => {
                            if (s.specificDate) return false;
                            if (s.room !== room) return false;
                            if (s.dayOfWeek !== dayOfWeek) return false;

                            // Check class active status & date range
                            const c = currentClasses.find(x => x.id === s.classId);
                            if (!c || c.status === 'inactive') return false;
                            if (c.startDate && dateStr < c.startDate) return false;
                            if (c.endDate && dateStr > c.endDate) return false;

                            // Check schedule-level startDate / effectiveFrom / endDate
                            const sStart = s.startDate || s.effectiveFrom;
                            if (sStart && dateStr < sStart) return false;
                            if (s.endDate && dateStr > s.endDate) return false;

                            // Check if this recurring session is cancelled or moved away on dateStr
                            const hasException = currentExceptions.some(ex => ex.scheduleId === s.id && ex.originalDate === dateStr);
                            if (hasException) return false;

                            return startTime < s.endTime && endTime > s.startTime;
                        });
                        if (recurringConflict) {
                            conflictInfo = `lớp ${getClassName(recurringConflict.classId)} (${recurringConflict.startTime} - ${recurringConflict.endTime})`;
                        }
                    }

                    // 3. Check exceptions moved TO dateStr
                    if (!conflictInfo) {
                        const movedEx = currentExceptions.find(ex => {
                            if (ex.newDate !== dateStr) return false;
                            const origSch = allDB.find(s => s.id === ex.scheduleId);
                            const exRoom = ex.newRoom || (origSch ? origSch.room : '');
                            if (exRoom !== room) return false;
                            const exStart = ex.newStartTime || (origSch ? origSch.startTime : '');
                            const exEnd = ex.newEndTime || (origSch ? origSch.endTime : '');
                            return startTime < exEnd && endTime > exStart;
                        });
                        if (movedEx) {
                            const origSch = allDB.find(s => s.id === movedEx.scheduleId);
                            conflictInfo = `lớp ${origSch ? getClassName(origSch.classId) : 'bù'} (${movedEx.newStartTime} - ${movedEx.newEndTime})`;
                        }
                    }

                    if (conflictInfo) {
                        Modal.confirm({
                            title: 'Trùng phòng học',
                            message: `Phòng ${room} vào ngày ${DB.formatDate ? DB.formatDate(dateStr) : dateStr} đã có lịch học của ${conflictInfo}.<br><br>Bạn có chắc chắn muốn xếp trùng phòng học này không?`,
                            confirmText: 'Vẫn lưu',
                            cancelText: 'Hủy / Đổi lại'
                        });
                        Modal.bindConfirm(executeSave);
                        return;
                    }
                }

                await executeSave();
            } catch(e) {
                Toast.error('Lỗi', e.message);
            }
        },

        _buildAddContent(preselectClassId) {
            let rowsHtml = '';
            for (let i = 0; i < this._schedRows; i++) {
                rowsHtml += `
                    <div class="sched-add-row" style="display:flex;gap:8px;align-items:center;margin-bottom:8px;padding:10px;background:rgba(99,102,241,0.05);border-radius:8px;">
                        <select class="select" id="sa-day-${i}" style="width:100px;">
                            ${dayNames.map((d, j) => `<option value="${j + 2}">${d}</option>`).join('')}
                        </select>
                        <input type="time" class="input" id="sa-start-${i}" style="width:110px;" value="17:30" onchange="SchedulePage.autoSetEnd(${i})">
                        <span style="color:var(--text-muted);">→</span>
                        <input type="time" class="input" id="sa-end-${i}" style="width:110px;" value="19:00">
                        <select class="select" id="sa-room-${i}" style="width:100px;">
                            <option value="">Phòng</option>
                            <option value="Trệt">Trệt</option>
                            <option value="P.T1">P.T1</option>
                            <option value="P.T2">P.T2</option>
                            <option value="P.ST">P.ST</option>
                            <option value="Online">Online</option>
                        </select>
                        ${i > 0 ? `<button class="btn-icon" onclick="this.parentElement.remove()" title="Xóa"><i data-lucide="x" style="width:14px;"></i></button>` : ''}
                    </div>`;
            }

            const preCls = classes.find(c => c.id === preselectClassId);
            const defaultStartDate = preCls && preCls.startDate ? preCls.startDate : '';

            return `
                <div class="form-row">
                    <div class="form-group"><label class="form-label">Lớp *</label>
                        <select class="select" id="sa-class" onchange="SchedulePage.onAddClassChange(this.value)"><option value="">Chọn lớp</option>${classes.map(c => `<option value="${c.id}" ${c.id === preselectClassId ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
                    <div class="form-group"><label class="form-label">Ngày bắt đầu (Tùy chọn)</label>
                        <input type="date" class="input" id="sa-start-date" value="${defaultStartDate}">
                        <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">Để trống để hiện ở tất cả các tuần</div>
                    </div>
                </div>
                <div class="form-group">
                    <label class="form-label">Lịch học hàng tuần
                        <button class="btn btn-ghost btn-sm" onclick="SchedulePage.addScheduleRow()" style="font-size:12px;margin-left:8px;">
                            <i data-lucide="plus" style="width:14px;height:14px;"></i> Thêm thứ khác
                        </button>
                    </label>
                    <div id="schedule-rows">${rowsHtml}</div>
                </div>
            `;
        },

        onAddClassChange(classId) {
            const startInput = document.getElementById('sa-start-date');
            if (!startInput) return;
            const c = classes.find(x => x.id === classId);
            startInput.value = (c && c.startDate) ? c.startDate : '';
        },

        addScheduleRow() {
            this._schedRows++;
            const container = document.getElementById('schedule-rows');
            if (!container) return;
            const div = document.createElement('div');
            div.className = 'sched-add-row';
            div.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:8px;padding:10px;background:rgba(99,102,241,0.05);border-radius:8px;';
            const i = this._schedRows - 1;
            div.innerHTML = `
                <select class="select" id="sa-day-${i}" style="width:100px;">
                    ${dayNames.map((d, j) => `<option value="${j + 2}">${d}</option>`).join('')}
                </select>
                <input type="time" class="input" id="sa-start-${i}" style="width:110px;" value="17:30" onchange="SchedulePage.autoSetEnd(${i})">
                <span style="color:var(--text-muted);">→</span>
                <input type="time" class="input" id="sa-end-${i}" style="width:110px;" value="19:00">
                <select class="select" id="sa-room-${i}" style="width:100px;">
                    <option value="">Phòng</option>
                    <option value="Trệt">Trệt</option>
                    <option value="P.T1">P.T1</option>
                    <option value="P.T2">P.T2</option>
                    <option value="P.ST">P.ST</option>
                    <option value="Online">Online</option>
                </select>
                <button class="btn-icon" onclick="this.parentElement.remove()" title="Xóa"><i data-lucide="x" style="width:14px;"></i></button>
            `;
            container.appendChild(div);
            if (window.lucide) lucide.createIcons();
        },

        async saveNewSchedules() {
            const classId = document.getElementById('sa-class').value;
            const startDate = document.getElementById('sa-start-date').value;
            if (!classId) { Toast.warning('Chọn lớp'); return; }

            const rows = document.querySelectorAll('.sched-add-row');
            const toAdd = [];
            rows.forEach((row, i) => {
                const dayEl = row.querySelector(`[id^="sa-day"]`);
                const startEl = row.querySelector(`[id^="sa-start"]`);
                const endEl = row.querySelector(`[id^="sa-end"]`);
                const roomEl = row.querySelector(`[id^="sa-room"]`);
                if (dayEl && startEl && endEl) {
                    const newItem = {
                        classId,
                        dayOfWeek: parseInt(dayEl.value),
                        startTime: startEl.value,
                        endTime: endEl.value,
                        room: roomEl ? roomEl.value : ''
                    };
                    if (startDate) newItem.startDate = startDate;
                    toAdd.push(newItem);
                }
            });

            if (toAdd.length === 0) return;

            const executeSave = async () => {
                await DB.addSchedulesBatch(toAdd);
                
                // Update class room (and startDate if class had none or new startDate is earlier)
                const roomToUpdate = toAdd.find(s => s.room)?.room;
                const c = classes.find(x => x.id === classId);
                const updateData = {};
                if (roomToUpdate) updateData.room = roomToUpdate;
                if (startDate && c && (!c.startDate || startDate < c.startDate)) updateData.startDate = startDate;
                if (Object.keys(updateData).length > 0) {
                    await DB.updateClass(classId, updateData);
                    if (c) Object.assign(c, updateData);
                }

                Modal.close();
                Toast.success('Đã thêm ' + toAdd.length + ' lịch học');
                schedules = await DB.getSchedules();
                scheduleExceptions = await DB.getScheduleExceptions();
                render();
            };

            try {
                const [allDB, currentClasses] = await Promise.all([
                    DB.getSchedules(),
                    DB.getClasses()
                ]);
                classes = currentClasses;

                const conflicts = [];
                for (const item of toAdd) {
                    if (!item.room || item.room === 'Online') continue;
                    const firstOccDate = getFirstOccurrenceDate(startDate, item.dayOfWeek);
                    const matched = allDB.filter(s =>
                        isRecurringScheduleActiveFrom(s, firstOccDate, currentClasses) &&
                        s.dayOfWeek === item.dayOfWeek &&
                        s.room === item.room &&
                        item.startTime < s.endTime && item.endTime > s.startTime
                    );
                    conflicts.push(...matched);
                }

                if (conflicts.length > 0) {
                    showRoomConflictModal(conflicts, executeSave, executeSave);
                    return;
                }

                await executeSave();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        // === EDIT ===
        editSchedule(id) {
            if (!canEdit) return;
            const sch = schedules.find(s => s.id === id);
            if (!sch) return;

            if (sch.specificDate) {
                Modal.show({
                    title: 'Sửa buổi học (Lẻ / Bù)',
                    content: `
                        <div class="form-group"><label class="form-label">Lớp</label>
                            <select class="select" id="se-class">${classes.map(c => `<option value="${c.id}" ${c.id === sch.classId ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
                        <div class="form-row">
                            <div class="form-group"><label class="form-label">Ngày học</label>
                                <input type="date" class="input" id="se-date" value="${sch.specificDate}"></div>
                            <div class="form-group"><label class="form-label">Phòng</label>
                                <select class="select" id="se-room">
                                    <option value="" ${!sch.room ? 'selected' : ''}>Phòng</option>
                                    <option value="Trệt" ${sch.room === 'Trệt' ? 'selected' : ''}>Trệt</option>
                                    <option value="P.T1" ${sch.room === 'P.T1' ? 'selected' : ''}>P.T1</option>
                                    <option value="P.T2" ${sch.room === 'P.T2' ? 'selected' : ''}>P.T2</option>
                                    <option value="P.ST" ${sch.room === 'P.ST' ? 'selected' : ''}>P.ST</option>
                                    <option value="Online" ${sch.room === 'Online' ? 'selected' : ''}>Online</option>
                                </select>
                            </div>
                        </div>
                        <div class="form-row">
                            <div class="form-group"><label class="form-label">Bắt đầu</label>
                                <input type="time" class="input" id="se-start" value="${sch.startTime}"></div>
                            <div class="form-group"><label class="form-label">Kết thúc</label>
                                <input type="time" class="input" id="se-end" value="${sch.endTime}"></div>
                        </div>
                        <div class="form-group"><label class="form-label">Ghi chú / Loại buổi học</label>
                            <input type="text" class="input" id="se-note" value="${sch.note || 'Buổi lẻ'}"></div>
                    `,
                    footer: `
                        <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                        <button class="btn btn-primary" onclick="SchedulePage.saveEditOneOff('${id}')">Cập nhật</button>
                    `
                });
                if (window.lucide) lucide.createIcons();
                return;
            }

            const defaultEffDate = sch.startDate || '2026-09-07';

            Modal.show({
                title: 'Sửa lịch học định kỳ',
                content: `
                    <div class="form-group"><label class="form-label">Lớp</label>
                        <select class="select" id="se-class">${classes.map(c => `<option value="${c.id}" ${c.id === sch.classId ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
                    <div class="form-row">
                        <div class="form-group"><label class="form-label">Thứ trong tuần</label>
                            <select class="select" id="se-day">${dayNames.map((d, j) => `<option value="${j+2}" ${j+2 === sch.dayOfWeek ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
                        <div class="form-group"><label class="form-label">Phòng học</label>
                            <select class="select" id="se-room">
                                <option value="" ${!sch.room ? 'selected' : ''}>Phòng</option>
                                <option value="Trệt" ${sch.room === 'Trệt' ? 'selected' : ''}>Trệt</option>
                                <option value="P.T1" ${sch.room === 'P.T1' ? 'selected' : ''}>P.T1</option>
                                <option value="P.T2" ${sch.room === 'P.T2' ? 'selected' : ''}>P.T2</option>
                                <option value="P.ST" ${sch.room === 'P.ST' ? 'selected' : ''}>P.ST</option>
                                <option value="Online" ${sch.room === 'Online' ? 'selected' : ''}>Online</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group"><label class="form-label">Bắt đầu</label>
                            <input type="time" class="input" id="se-start" value="${sch.startTime}"></div>
                        <div class="form-group"><label class="form-label">Kết thúc</label>
                            <input type="time" class="input" id="se-end" value="${sch.endTime}"></div>
                    </div>

                    <div style="margin-top:14px;padding:12px;background:var(--bg-hover, #f8fafc);border-radius:8px;border:1px solid var(--border-color,#e2e8f0);">
                        <label class="form-label" style="font-weight:600;display:flex;align-items:center;gap:6px;margin-bottom:8px;color:var(--primary,#4f46e5);">
                            📅 Phạm vi áp dụng lịch mới
                        </label>
                        <div style="display:flex;flex-direction:column;gap:8px;">
                            <label style="display:flex;align-items:flex-start;gap:8px;font-size:13px;cursor:pointer;">
                                <input type="radio" name="se-scope" value="from_date" checked style="margin-top:2px;" onchange="document.getElementById('se-date-wrap').style.display='block'">
                                <div>
                                    <strong>Áp dụng từ ngày chỉ định trở đi</strong>
                                    <div style="font-size:11px;color:var(--text-muted);">Giữ nguyên lịch cũ trong các tuần trước ngày này</div>
                                </div>
                            </label>
                            <div id="se-date-wrap" style="margin-left:24px;margin-top:2px;">
                                <div style="display:flex;align-items:center;gap:8px;">
                                    <span style="font-size:13px;color:var(--text-secondary);">Lịch mới áp dụng từ ngày:</span>
                                    <input type="date" class="input" id="se-effective-date" value="${defaultEffDate}" style="max-width:180px;">
                                </div>
                            </div>
                            <label style="display:flex;align-items:flex-start;gap:8px;font-size:13px;cursor:pointer;margin-top:4px;">
                                <input type="radio" name="se-scope" value="all" style="margin-top:2px;" onchange="document.getElementById('se-date-wrap').style.display='none'">
                                <div>
                                    <strong>Thay đổi toàn bộ lịch</strong>
                                    <div style="font-size:11px;color:var(--text-muted);">Cập nhật cho tất cả các tuần trong quá khứ và tương lai</div>
                                </div>
                            </label>
                        </div>
                    </div>
                `,
                footer: `
                    <div style="display:flex;justify-content:space-between;width:100%;">
                        <button class="btn btn-ghost" onclick="SchedulePage.showAddSchedule('${sch.classId}', 'one-off')"><i data-lucide="plus"></i> Thêm buổi khác</button>
                        <div style="display:flex;gap:8px;">
                            <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                            <button class="btn btn-primary" onclick="SchedulePage.saveEdit('${id}')">💾 Cập nhật lịch</button>
                        </div>
                    </div>
                `
            });
            if (window.lucide) lucide.createIcons();
        },

        async saveEditOneOff(id) {
            try {
                const dateStr = document.getElementById('se-date').value;
                const [y, m, d] = dateStr.split('-').map(Number);
                const dateObj = new Date(y, m - 1, d);
                const jsDay = dateObj.getDay();
                const dayOfWeek = jsDay === 0 ? 8 : jsDay + 1;

                const newData = {
                    classId: document.getElementById('se-class').value,
                    specificDate: dateStr,
                    dayOfWeek,
                    startTime: document.getElementById('se-start').value,
                    endTime: document.getElementById('se-end').value,
                    room: document.getElementById('se-room').value,
                    note: document.getElementById('se-note').value
                };

                await DB.updateSchedule(id, newData);
                Modal.close();
                schedules = await DB.getSchedules();
                scheduleExceptions = await DB.getScheduleExceptions();
                render();
                Toast.success('Đã cập nhật buổi học');
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        async saveEdit(id) {
            try {
                const sch = schedules.find(s => s.id === id);
                if (!sch) return;

                const classId = document.getElementById('se-class').value;
                const dayOfWeek = parseInt(document.getElementById('se-day').value);
                const startTime = document.getElementById('se-start').value;
                const endTime = document.getElementById('se-end').value;
                const room = document.getElementById('se-room').value;

                const scopeEl = document.querySelector('input[name="se-scope"]:checked');
                const applyScope = scopeEl ? scopeEl.value : 'from_date';
                const effectiveDateStr = document.getElementById('se-effective-date')?.value || '2026-09-07';

                if (!startTime || !endTime) { Toast.warning('Nhập giờ', 'Vui lòng chọn đầy đủ giờ học'); return; }
                if (startTime >= endTime) { Toast.warning('Giờ không hợp lệ', 'Giờ bắt đầu phải trước giờ kết thúc'); return; }

                const executeEditSave = async () => {
                    if (applyScope === 'from_date' && effectiveDateStr) {
                        const prevDayStr = addDaysLocalStr(effectiveDateStr, -1);

                        if (sch.startDate && effectiveDateStr <= sch.startDate) {
                            await DB.updateSchedule(id, {
                                classId, dayOfWeek, startTime, endTime, room,
                                startDate: effectiveDateStr,
                                effectiveFrom: null
                            });
                        } else {
                            // 1. End old schedule on prevDayStr
                            await DB.updateSchedule(id, { endDate: prevDayStr });

                            // 2. Create new schedule starting from effectiveDateStr
                            await DB.addSchedule({
                                classId,
                                dayOfWeek,
                                startTime,
                                endTime,
                                room: room || '',
                                startDate: effectiveDateStr
                            });
                        }
                    } else {
                        await DB.updateSchedule(id, {
                            classId, dayOfWeek, startTime, endTime, room,
                            startDate: null,
                            effectiveFrom: null,
                            endDate: null
                        });
                    }
                    
                    const c = classes.find(x => x.id === classId);
                    const clsUpdate = {};
                    if (room) clsUpdate.room = room;
                    if (applyScope === 'from_date' && effectiveDateStr && c && c.startDate && effectiveDateStr < c.startDate) {
                        clsUpdate.startDate = effectiveDateStr;
                    }
                    if (Object.keys(clsUpdate).length > 0) {
                        await DB.updateClass(classId, clsUpdate);
                        if (c) Object.assign(c, clsUpdate);
                    }

                    Modal.close();
                    schedules = await DB.getSchedules();
                    scheduleExceptions = await DB.getScheduleExceptions();
                    render();
                    Toast.success('Đã cập nhật');
                };

                if (room && room !== 'Online') {
                    const [allDB, currentClasses] = await Promise.all([
                        DB.getSchedules(),
                        DB.getClasses()
                    ]);
                    classes = currentClasses;
                    const firstOccDate = getFirstOccurrenceDate(applyScope === 'from_date' ? effectiveDateStr : formatLocalDateStr(new Date()), dayOfWeek);
                    const conflicts = allDB.filter(s =>
                        s.id !== id &&
                        isRecurringScheduleActiveFrom(s, firstOccDate, currentClasses) &&
                        s.dayOfWeek === dayOfWeek &&
                        s.room === room &&
                        startTime < s.endTime && endTime > s.startTime
                    );
                    if (conflicts.length > 0) {
                        showRoomConflictModal(conflicts, executeEditSave, executeEditSave);
                        return;
                    }
                }

                await executeEditSave();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        removeSchedule(id, exceptionId = null, occurrenceDate = '', isOneOff = false) {
            if (exceptionId) {
                Modal.confirm({ title: 'Khôi phục lịch gốc', message: 'Bạn đang thao tác trên một buổi học đã được bù/đổi lịch. Việc xóa sẽ khôi phục lại lịch gốc. Bạn có chắc chắn?', confirmText: 'Khôi phục', danger: true });
                Modal.bindConfirm(async () => {
                    try {
                        await DB.deleteScheduleException(exceptionId);
                        scheduleExceptions = await DB.getScheduleExceptions();
                        render();
                        Toast.success('Đã khôi phục lịch gốc');
                    } catch(e) { Toast.error('Lỗi', e.message); }
                });
            } else if (isOneOff) {
                let dateFmt = occurrenceDate;
                if (occurrenceDate) {
                    const [y, m, d] = occurrenceDate.split('-');
                    dateFmt = `${d}/${m}/${y}`;
                }
                Modal.confirm({
                    title: 'Xóa buổi học',
                    message: `Bạn có chắc chắn muốn xóa buổi học ngày <strong>${dateFmt}</strong> không?`,
                    confirmText: 'Xóa buổi học',
                    danger: true
                });
                Modal.bindConfirm(async () => {
                    try {
                        await DB.deleteSchedule(id);
                        schedules = await DB.getSchedules();
                        scheduleExceptions = await DB.getScheduleExceptions();
                        render();
                        Toast.success('Đã xóa buổi học');
                    } catch(e) { Toast.error('Lỗi', e.message); }
                });
            } else {
                let dateFmt = occurrenceDate;
                if (occurrenceDate) {
                    const [y, m, d] = occurrenceDate.split('-');
                    dateFmt = `${d}/${m}/${y}`;
                }
                Modal.show({
                    title: 'Xóa lịch học định kỳ',
                    content: `
                        <p style="margin-bottom: 10px; font-size: 14px; color: var(--text-secondary);">Chọn cách xóa lịch buổi học ngày <strong>${dateFmt}</strong>:</p>
                        <ul style="font-size: 13px; color: var(--text-muted); padding-left: 18px; line-height: 1.6;">
                            <li><strong>Nghỉ 1 buổi này:</strong> Chỉ ẩn duy nhất ngày ${dateFmt}, các tuần sau vẫn giữ nguyên.</li>
                            ${occurrenceDate ? `<li><strong>Xóa từ ${dateFmt} trở đi:</strong> Giữ lại lịch sử các tuần cũ và giải phóng hoàn toàn phòng học từ ngày ${dateFmt} trở về sau.</li>` : ''}
                            <li><strong>Xóa toàn bộ:</strong> Xóa vĩnh viễn lịch định kỳ này khỏi hệ thống.</li>
                        </ul>
                    `,
                    footer: `
                        <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                        <button class="btn btn-warning" onclick="SchedulePage._processRemove('${id}', '${occurrenceDate}', 'single')">Nghỉ 1 buổi này</button>
                        ${occurrenceDate ? `<button class="btn btn-primary" onclick="SchedulePage._processRemove('${id}', '${occurrenceDate}', 'from_date')">Xóa từ ${dateFmt} trở đi</button>` : ''}
                        <button class="btn btn-danger" onclick="SchedulePage._processRemove('${id}', '${occurrenceDate}', 'all')">Xóa toàn bộ</button>
                    `
                });
            }
        },

        async _processRemove(id, occurrenceDate, mode) {
            Modal.close();
            try {
                // Backward compatibility if boolean is passed
                const action = mode === true ? 'all' : (mode === false ? 'single' : mode);
                if (action === 'all') {
                    await DB.deleteSchedule(id);
                    Toast.success('Đã xóa hoàn toàn lịch định kỳ');
                } else if (action === 'from_date' && occurrenceDate) {
                    const sch = schedules.find(s => s.id === id);
                    const sStart = sch ? (sch.startDate || sch.effectiveFrom) : null;
                    if (sStart && occurrenceDate <= sStart) {
                        await DB.deleteSchedule(id);
                    } else {
                        const prevDayStr = addDaysLocalStr(occurrenceDate, -1);
                        await DB.updateSchedule(id, { endDate: prevDayStr });
                    }
                    Toast.success('Đã kết thúc lịch từ ngày ' + (DB.formatDate ? DB.formatDate(occurrenceDate) : occurrenceDate));
                } else if (occurrenceDate) {
                    const exData = {
                        scheduleId: id,
                        originalDate: occurrenceDate,
                        newDate: null,
                        newStartTime: null,
                        newEndTime: null,
                        newRoom: null,
                        note: 'Nghỉ học'
                    };
                    await DB.addScheduleException(exData);
                    Toast.success('Đã đánh dấu nghỉ buổi học');
                }
                schedules = await DB.getSchedules();
                scheduleExceptions = await DB.getScheduleExceptions();
                render();
            } catch(e) { Toast.error('Lỗi', e.message); }
        },

        async repairTodayEdits() {
            try {
                let restoredCount = 0;
                const allSchedules = await DB.getSchedules();

                for (const s of allSchedules) {
                    if (s.specificDate) continue;

                    if (s.startDate === '2026-09-07' || s.effectiveFrom === '2026-09-07') {
                        await DB.updateSchedule(s.id, {
                            startDate: firebase.firestore.FieldValue.delete(),
                            effectiveFrom: firebase.firestore.FieldValue.delete()
                        });
                        delete s.startDate;
                        delete s.effectiveFrom;
                        restoredCount++;
                    }
                }

                schedules = await DB.getSchedules();
                render();
                Toast.success('Đã khôi phục đầy đủ các tuần!', 'Tất cả các tuần trước đã được hiển thị lại bình thường.');
            } catch(e) {
                Toast.error('Lỗi khôi phục', e.message);
            }
        },

        showRestoreOldScheduleModal(preselectClassId = '') {
            const content = `
                <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px;line-height:1.5;">
                    Chức năng này giúp bạn thiết lập đầy đủ tất cả các buổi trong tuần cho <strong>Lịch cũ (Áp dụng đến hết 06/09)</strong> và <strong>Lịch mới (Áp dụng từ 07/09 trở đi)</strong> cho các lớp như <em>Anh văn 8, Toán 8...</em>
                </p>

                <div class="form-group">
                    <label class="form-label" style="font-weight:600;">Chọn lớp học cần tách lịch *</label>
                    <select class="select" id="split-class" onchange="SchedulePage._onSplitClassChange(this.value)">
                        <option value="">-- Chọn lớp học --</option>
                        ${classes.map(c => `<option value="${c.id}" ${c.id === preselectClassId ? 'selected' : ''}>${c.name}</option>`).join('')}
                    </select>
                </div>

                <div id="split-form-body" style="display:none;margin-top:16px;">
                    <div style="padding:14px;background:rgba(239, 68, 68, 0.05);border:1px solid rgba(239, 68, 68, 0.2);border-radius:10px;margin-bottom:14px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                            <h4 style="font-size:13px;color:#dc2626;margin:0;display:flex;align-items:center;gap:6px;font-weight:700;">
                                ⏮️ LỊCH CŨ (Áp dụng cho các tuần đến hết Chủ nhật 06/09/2026)
                            </h4>
                            <button type="button" class="btn btn-ghost btn-sm" onclick="SchedulePage.addSplitRow('old')" style="font-size:12px;color:#dc2626;">
                                <i data-lucide="plus" style="width:14px;height:14px;"></i> Thêm buổi cũ
                            </button>
                        </div>
                        <div id="split-old-rows"></div>
                    </div>

                    <div style="padding:14px;background:rgba(16, 185, 129, 0.05);border:1px solid rgba(16, 185, 129, 0.2);border-radius:10px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                            <h4 style="font-size:13px;color:#059669;margin:0;display:flex;align-items:center;gap:6px;font-weight:700;">
                                ⏭️ LỊCH MỚI (Áp dụng cho các tuần từ Thứ 2 07/09/2026 trở đi)
                            </h4>
                            <button type="button" class="btn btn-ghost btn-sm" onclick="SchedulePage.addSplitRow('new')" style="font-size:12px;color:#059669;">
                                <i data-lucide="plus" style="width:14px;height:14px;"></i> Thêm buổi mới
                            </button>
                        </div>
                        <div id="split-new-rows"></div>
                    </div>
                </div>
            `;

            Modal.show({
                title: 'Tách lịch cũ & lịch mới theo mốc 07/09',
                size: 'lg',
                content: content,
                footer: `
                    <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                    <button class="btn btn-primary" onclick="SchedulePage.saveSplitClassSchedule()">💾 Lưu tách lịch</button>
                `
            });

            if (preselectClassId) {
                this._onSplitClassChange(preselectClassId);
            }
        },

        _buildSplitRow(type, data = {}) {
            const dayOfWeek = data.dayOfWeek || 2;
            const startTime = data.startTime || '17:30';
            const endTime = data.endTime || '19:00';
            const room = data.room || '';

            return `
                <div class="split-row-${type}" style="display:flex;gap:8px;align-items:center;margin-bottom:8px;padding:8px;background:var(--bg-card,#fff);border-radius:6px;border:1px solid var(--border-color,#e2e8f0);">
                    <select class="select split-${type}-day" style="flex:1.2;">
                        ${dayNames.map((d, j) => `<option value="${j+2}" ${j+2 === dayOfWeek ? 'selected' : ''}>${d}</option>`).join('')}
                    </select>
                    <input type="time" class="input split-${type}-start" style="flex:1;" value="${startTime}">
                    <span style="color:var(--text-muted);">→</span>
                    <input type="time" class="input split-${type}-end" style="flex:1;" value="${endTime}">
                    <select class="select split-${type}-room" style="flex:1;">
                        <option value="" ${!room ? 'selected' : ''}>Phòng</option>
                        <option value="Trệt" ${room === 'Trệt' ? 'selected' : ''}>Trệt</option>
                        <option value="P.T1" ${room === 'P.T1' ? 'selected' : ''}>P.T1</option>
                        <option value="P.T2" ${room === 'P.T2' ? 'selected' : ''}>P.T2</option>
                        <option value="P.ST" ${room === 'P.ST' ? 'selected' : ''}>P.ST</option>
                        <option value="Online" ${room === 'Online' ? 'selected' : ''}>Online</option>
                    </select>
                    <button type="button" class="btn-icon" style="color:var(--danger,#ef4444);padding:4px;" onclick="this.parentElement.remove()" title="Xóa buổi này">
                        <i data-lucide="x" style="width:14px;height:14px;"></i>
                    </button>
                </div>
            `;
        },

        addSplitRow(type, data = {}) {
            const container = document.getElementById(`split-${type}-rows`);
            if (!container) return;
            const div = document.createElement('div');
            div.innerHTML = this._buildSplitRow(type, data);
            container.appendChild(div.firstElementChild);
            if (window.lucide) lucide.createIcons();
        },

        _onSplitClassChange(classId) {
            const body = document.getElementById('split-form-body');
            if (!body) return;
            if (!classId) { body.style.display = 'none'; return; }
            body.style.display = 'block';

            const oldContainer = document.getElementById('split-old-rows');
            const newContainer = document.getElementById('split-new-rows');
            oldContainer.innerHTML = '';
            newContainer.innerHTML = '';

            // Find existing schedules for this class
            const classSchs = schedules.filter(s => s.classId === classId && !s.specificDate);
            const oldSchs = classSchs.filter(s => s.endDate === '2026-09-06');
            const newSchs = classSchs.filter(s => s.startDate === '2026-09-07');

            if (oldSchs.length > 0) {
                oldSchs.forEach(s => this.addSplitRow('old', s));
            } else if (classSchs.length > 0) {
                classSchs.forEach(s => this.addSplitRow('old', s));
            } else {
                this.addSplitRow('old', { dayOfWeek: 2, startTime: '17:30', endTime: '19:00' });
            }

            if (newSchs.length > 0) {
                newSchs.forEach(s => this.addSplitRow('new', s));
            } else if (classSchs.length > 0) {
                classSchs.forEach(s => this.addSplitRow('new', s));
            } else {
                this.addSplitRow('new', { dayOfWeek: 2, startTime: '17:30', endTime: '19:00' });
            }
        },

        async saveSplitClassSchedule() {
            try {
                const classId = document.getElementById('split-class').value;
                if (!classId) { Toast.warning('Chọn lớp', 'Vui lòng chọn lớp học'); return; }

                const oldRows = document.querySelectorAll('.split-row-old');
                const newRows = document.querySelectorAll('.split-row-new');

                if (oldRows.length === 0) { Toast.warning('Thiếu lịch cũ', 'Vui lòng thêm ít nhất 1 buổi cho Lịch cũ'); return; }
                if (newRows.length === 0) { Toast.warning('Thiếu lịch mới', 'Vui lòng thêm ít nhất 1 buổi cho Lịch mới'); return; }

                const oldItems = [];
                oldRows.forEach(row => {
                    const day = parseInt(row.querySelector('.split-old-day').value);
                    const start = row.querySelector('.split-old-start').value;
                    const end = row.querySelector('.split-old-end').value;
                    const room = row.querySelector('.split-old-room').value;
                    if (start && end) {
                        oldItems.push({ classId, dayOfWeek: day, startTime: start, endTime: end, room: room || '', endDate: '2026-09-06' });
                    }
                });

                const newItems = [];
                newRows.forEach(row => {
                    const day = parseInt(row.querySelector('.split-new-day').value);
                    const start = row.querySelector('.split-new-start').value;
                    const end = row.querySelector('.split-new-end').value;
                    const room = row.querySelector('.split-new-room').value;
                    if (start && end) {
                        newItems.push({ classId, dayOfWeek: day, startTime: start, endTime: end, room: room || '', startDate: '2026-09-07' });
                    }
                });

                // Delete existing recurring schedules for this class
                const existing = schedules.filter(s => s.classId === classId && !s.specificDate);
                for (const s of existing) {
                    await DB.deleteSchedule(s.id);
                }

                // Add Old Schedules (<= 2026-09-06)
                for (const item of oldItems) {
                    await DB.addSchedule(item);
                }

                // Add New Schedules (>= 2026-09-07)
                for (const item of newItems) {
                    await DB.addSchedule(item);
                }

                const lastRoom = newItems.find(x => x.room)?.room || oldItems.find(x => x.room)?.room;
                if (lastRoom) {
                    await DB.updateClass(classId, { room: lastRoom });
                    const c = classes.find(x => x.id === classId);
                    if (c) c.room = lastRoom;
                }

                Modal.close();
                schedules = await DB.getSchedules();
                render();
                Toast.success('Tách lịch thành công', `Đã lưu ${oldItems.length} buổi lịch cũ (đến 06/09) và ${newItems.length} buổi lịch mới (từ 07/09) cho lớp ${getClassName(classId)}`);
            } catch(e) {
                Toast.error('Lỗi tách lịch', e.message);
            }
        },

        async restoreSchedulesFromAttendance(silent = false) {
            try {
                const allClasses = await DB.getClasses();
                const allSchedules = await DB.getSchedules();
                const allAttendanceSnap = await window.db.collection('attendance').get();

                const attendanceDocs = allAttendanceSnap.docs.map(d => d.data());
                let restoredCount = 0;

                for (const c of allClasses) {
                    const classId = c.id;
                    const classAtt = attendanceDocs.filter(a => a.classId === classId && a.date && a.date <= '2026-09-06');
                    if (classAtt.length === 0) continue;

                    const daysOfWeekFound = new Set();
                    classAtt.forEach(a => {
                        const [y, m, d] = a.date.split('-').map(Number);
                        const dt = new Date(y, m - 1, d);
                        let jsDay = dt.getDay() + 1;
                        if (jsDay === 1) jsDay = 8;
                        daysOfWeekFound.add(jsDay);
                    });

                    const existingClassSchs = allSchedules.filter(s => s.classId === classId && !s.specificDate);
                    const oldSchs = existingClassSchs.filter(s => s.endDate === '2026-09-06');

                    for (const dayOfWeek of daysOfWeekFound) {
                        const hasOldDay = oldSchs.some(s => s.dayOfWeek === dayOfWeek);
                        if (!hasOldDay) {
                            const templateSch = existingClassSchs.find(s => s.dayOfWeek === dayOfWeek) || existingClassSchs[0];
                            const startTime = templateSch ? templateSch.startTime : '17:30';
                            const endTime = templateSch ? templateSch.endTime : '19:00';
                            const room = templateSch ? templateSch.room : (c.room || '');

                            await DB.addSchedule({
                                classId,
                                dayOfWeek,
                                startTime,
                                endTime,
                                room,
                                endDate: '2026-09-06'
                            });
                            restoredCount++;
                        }
                    }

                    const currentSchs = existingClassSchs.filter(s => !s.endDate && !s.startDate);
                    for (const s of currentSchs) {
                        await DB.updateSchedule(s.id, { startDate: '2026-09-07' });
                    }
                }

                schedules = await DB.getSchedules();
                render();
                if (!silent) {
                    if (restoredCount > 0) {
                        Toast.success('Đã khôi phục từ Điểm danh!', `Đã khôi phục ${restoredCount} ca học quá khứ từ dữ liệu điểm danh thực tế.`);
                    } else {
                        Toast.info('Thông báo', 'Dữ liệu lịch học quá khứ đã được khôi phục đầy đủ.');
                    }
                }
            } catch(e) {
                console.warn('Restore from attendance:', e);
                if (!silent) Toast.error('Lỗi khôi phục lịch', e.message);
            }
        },

        showRevertTo2100Modal() {
            let classBlocksHtml = '';

            classes.forEach(c => {
                const classSchs = schedules.filter(s => s.classId === c.id && !s.specificDate);
                let rowsHtml = '';

                if (classSchs.length > 0) {
                    classSchs.forEach((s, i) => {
                        rowsHtml += this._buildClassScheduleRow(c.id, i, s);
                    });
                } else {
                    rowsHtml += this._buildClassScheduleRow(c.id, 0, { dayOfWeek: 2, startTime: '17:30', endTime: '19:00', room: c.room || '' });
                }

                classBlocksHtml += `
                    <div class="class-sched-block" data-class-id="${c.id}" style="margin-bottom:14px;padding:12px;background:var(--bg-card,#fff);border:1px solid var(--border-color,#e2e8f0);border-radius:10px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                            <strong style="font-size:14px;color:var(--primary,#4f46e5);">${c.name}</strong>
                            <button type="button" class="btn btn-ghost btn-sm" style="font-size:11px;color:var(--primary,#4f46e5);" onclick="SchedulePage.addClassSchedRow('${c.id}')">
                                <i data-lucide="plus" style="width:12px;height:12px;"></i> Thêm buổi
                            </button>
                        </div>
                        <div class="class-sched-rows-${c.id}">${rowsHtml}</div>
                    </div>
                `;
            });

            const content = `
                <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px;line-height:1.5;">
                    Kiểm tra và điều chỉnh toàn bộ danh sách lịch học của tất cả các lớp về đúng khung giờ/thứ <strong>ban đầu lúc 21:00 PM</strong>. Sau khi bấm lưu, hệ thống sẽ làm sạch dữ liệu và đưa thời khóa biểu về lịch cố định 21:00 PM nguyên bản!
                </p>
                <div style="max-height:60vh;overflow-y:auto;padding-right:6px;">
                    ${classBlocksHtml}
                </div>
            `;

            Modal.show({
                title: 'Khôi phục toàn bộ Lịch học về thời điểm 21:00 PM',
                size: 'lg',
                content: content,
                footer: `
                    <button class="btn btn-secondary" onclick="Modal.close()">Hủy</button>
                    <button class="btn btn-primary" onclick="SchedulePage.saveRevertTo2100()">💾 Lưu & Khôi phục về 21:00 PM</button>
                `
            });

            if (window.lucide) lucide.createIcons();
        },

        _buildClassScheduleRow(classId, index, data = {}) {
            const dayOfWeek = data.dayOfWeek || 2;
            const startTime = data.startTime || '17:30';
            const endTime = data.endTime || '19:00';
            const room = data.room || '';

            return `
                <div class="class-sched-row" style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
                    <select class="select cs-day" style="flex:1.2;">
                        ${dayNames.map((d, j) => `<option value="${j+2}" ${j+2 === dayOfWeek ? 'selected' : ''}>${d}</option>`).join('')}
                    </select>
                    <input type="time" class="input cs-start" style="flex:1;" value="${startTime}">
                    <span style="color:var(--text-muted);">→</span>
                    <input type="time" class="input cs-end" style="flex:1;" value="${endTime}">
                    <select class="select cs-room" style="flex:1;">
                        <option value="" ${!room ? 'selected' : ''}>Phòng</option>
                        <option value="Trệt" ${room === 'Trệt' ? 'selected' : ''}>Trệt</option>
                        <option value="P.T1" ${room === 'P.T1' ? 'selected' : ''}>P.T1</option>
                        <option value="P.T2" ${room === 'P.T2' ? 'selected' : ''}>P.T2</option>
                        <option value="P.ST" ${room === 'P.ST' ? 'selected' : ''}>P.ST</option>
                        <option value="Online" ${room === 'Online' ? 'selected' : ''}>Online</option>
                    </select>
                    <button type="button" class="btn-icon" style="color:var(--danger,#ef4444);padding:4px;" onclick="this.parentElement.remove()" title="Xóa buổi">
                        <i data-lucide="x" style="width:14px;height:14px;"></i>
                    </button>
                </div>
            `;
        },

        addClassSchedRow(classId) {
            const container = document.querySelector(`.class-sched-rows-${classId}`);
            if (!container) return;
            const div = document.createElement('div');
            div.innerHTML = this._buildClassScheduleRow(classId, container.children.length, {});
            container.appendChild(div.firstElementChild);
            if (window.lucide) lucide.createIcons();
        },

        async saveRevertTo2100() {
            try {
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const key = localStorage.key(i);
                    if (key && key.startsWith('sched_autofix')) {
                        localStorage.removeItem(key);
                    }
                }

                const snap = await window.db.collection('schedules').get();
                for (const doc of snap.docs) {
                    if (!doc.data().specificDate) {
                        await window.db.collection('schedules').doc(doc.id).delete();
                    }
                }

                const blocks = document.querySelectorAll('.class-sched-block');
                const toAdd = [];

                blocks.forEach(block => {
                    const classId = block.getAttribute('data-class-id');
                    const rows = block.querySelectorAll('.class-sched-row');
                    rows.forEach(row => {
                        const day = parseInt(row.querySelector('.cs-day').value);
                        const start = row.querySelector('.cs-start').value;
                        const end = row.querySelector('.cs-end').value;
                        const room = row.querySelector('.cs-room').value;
                        if (start && end) {
                            toAdd.push({
                                classId,
                                dayOfWeek: day,
                                startTime: start,
                                endTime: end,
                                room: room || ''
                            });
                        }
                    });
                });

                if (toAdd.length > 0) {
                    await DB.addSchedulesBatch(toAdd);
                }

                Modal.close();
                schedules = await DB.getSchedules();
                render();
                Toast.success('Đã khôi phục lịch học về 21:00 PM!', 'Toàn bộ thời khóa biểu đã được đưa về trạng thái 21:00 PM ban đầu.');
            } catch(e) {
                Toast.error('Lỗi khôi phục', e.message);
            }
        }
    };
});
