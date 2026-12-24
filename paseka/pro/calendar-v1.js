/* Пасека PRO — календарь событий пасеки.
 * Global helpers/state are provided by the main classic-script app.
 */

function addTaskFromCalendar(btn){
 var item=btn&&btn.closest?btn.closest('li'):(btn?btn.parentNode:null);
 var text=item&&item.childNodes&&item.childNodes.length?String(item.childNodes[0].textContent||'').trim():'';
 if(!text){toast('Не удалось прочитать пункт сезонного плана');return;}
 if(!Array.isArray(data.tasks))data.tasks=[];
 var due=calendarValidISO(calendarSelectedDate)?calendarSelectedDate:todayISO();
 if(data.tasks.some(function(task){return !task.done&&task.due===due&&task.text===text;})){toast('Такая задача на эту дату уже есть');return;}
 data.tasks.push({id:'t'+Math.random().toString(36).substr(2,9),text:text,due:due,done:false,category:'Сезонная работа',hiveId:'',notes:'Добавлено из сезонного календаря',remind:false});
 if(!save()){data.tasks.pop();return;}
 renderCalendarPlanner();renderTasks();renderDashboard();toast('Задача добавлена на '+fd(due));
}

function setCalendarMonth(m){
 m=Number(m);if(!Number.isInteger(m)||m<1||m>12)return;
 var year=calendarViewDate.getFullYear(),currentDay=(calendarValidISO(calendarSelectedDate)||calendarViewDate).getDate();
 var lastDay=new Date(year,m,0).getDate();
 calendarViewDate=new Date(year,m-1,1);
 calendarSelectedDate=localISO(new Date(year,m-1,Math.min(currentDay,lastDay)));
 var monthInput=document.getElementById('calendarMonth');if(monthInput)monthInput.value=String(m);
 renderCalendar();
}

function calendarMoveMonth(delta){
 delta=Number(delta);if(!Number.isFinite(delta)||!Number.isInteger(delta)||Math.abs(delta)>24)return;
 var current=calendarValidISO(calendarSelectedDate)||calendarViewDate;
 var target=new Date(calendarViewDate.getFullYear(),calendarViewDate.getMonth()+delta,1);
 var day=Math.min(current.getDate(),new Date(target.getFullYear(),target.getMonth()+1,0).getDate());
 calendarViewDate=target;calendarSelectedDate=localISO(new Date(target.getFullYear(),target.getMonth(),day));
 var monthInput=document.getElementById('calendarMonth');if(monthInput)monthInput.value=String(target.getMonth()+1);
 renderCalendar();
}

function calendarGoToday(){
 var now=new Date();calendarViewDate=new Date(now.getFullYear(),now.getMonth(),1);
 calendarSelectedDate=todayISO();
 var monthInput=document.getElementById('calendarMonth');if(monthInput)monthInput.value=String(now.getMonth()+1);
 renderCalendar();
}

function calendarSelectDate(iso){
 var selected=calendarValidISO(iso);if(!selected)return;
 calendarSelectedDate=localISO(selected);calendarViewDate=new Date(selected.getFullYear(),selected.getMonth(),1);
 var monthInput=document.getElementById('calendarMonth');if(monthInput)monthInput.value=String(selected.getMonth()+1);
 renderCalendar();
}

function calendarOpenTask(){
 calendarReturnAfterTask=true;
 showTab('tasks');
 openTaskModal(null,calendarSelectedDate);
}

function calendarValidISO(iso){
 var match=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!match)return null;
 var year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
 if(month<1||month>12||day<1||day>31)return null;
 var date=new Date(year,month-1,day);
 return date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day?date:null;
}

function calendarUnresolvedHealthFollowUps(){
 var checks=(data.healthChecks||[]).filter(function(check){return check&&calendarValidISO(check.followUpDate)&&calendarValidISO(check.date);});
 return checks.filter(function(check){
  return !checks.some(function(other){
   return other.id!==check.id&&other.hiveId===check.hiveId&&other.date>check.date&&other.date>=check.followUpDate;
  });
 });
}

function calendarTaskHtml(task){
 var html=taskHtml(task);
 var hive=(data.hives||[]).find(function(item){return item.id===task.hiveId;});
 if(!hive)return html;
 return '<div class="agenda-task-linked">'+html+'<div class="agenda-actions"><button type="button" class="btn small" data-hive="'+esc(hive.id)+'" onclick="openHiveHistory(this.dataset.hive)">История семьи · '+esc(hive.name)+'</button></div></div>';
}

function calendarRecordAction(label,recordId,action){
 return '<button type="button" class="btn small" data-record="'+esc(recordId)+'" onclick="'+action+'(this.dataset.record)">'+esc(label)+'</button>';
}

function calendarFamilyAction(hiveId){
 if(!hiveId||hiveId==='all')return '';
 var hive=(data.hives||[]).find(function(item){return item.id===hiveId;});
 if(!hive)return '';
 return '<button type="button" class="btn small" data-hive="'+esc(hive.id)+'" onclick="openHiveHistory(this.dataset.hive)">История семьи · '+esc(hive.name)+'</button>';
}

function calendarEventCard(title,details,actions){
 var lines=(details||[]).filter(function(value){return value!==null&&value!==undefined&&String(value).trim()!=='';});
 return '<div class="agenda-inspection"><b>'+esc(title)+'</b>'+(lines.length?lines.map(function(line){return '<div>'+esc(line)+'</div>';}).join(''):'<div>Запись сохранена</div>')+(actions&&actions.length?'<div class="agenda-actions">'+actions.join('')+'</div>':'')+'</div>';
}

function calendarEventSection(label,items,emptyText){
 return '<div class="agenda-section-label">'+esc(label)+'</div>'+(items&&items.length?items.join(''):'<div class="agenda-empty-note">'+esc(emptyText)+'</div>');
}

function calendarPlannerHtml(){
 var year=calendarViewDate.getFullYear(),month=calendarViewDate.getMonth();
 var monthNames=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
 var weekNames=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
 var today=todayISO(),active=(data.tasks||[]).filter(function(t){return !t.done&&calendarValidISO(t.due);});
 var overdue=active.filter(function(t){return t.due<today;}).length;
 var todayCount=active.filter(function(t){return t.due===today;}).length;
 var weekEnd=new Date();weekEnd.setDate(weekEnd.getDate()+7);var weekEndIso=localISO(weekEnd);
 var weekCount=active.filter(function(t){return t.due>=today&&t.due<=weekEndIso;}).length;
 var healthFollowUps=calendarUnresolvedHealthFollowUps();
 var healthDue=healthFollowUps.filter(function(c){return c.followUpDate<=weekEndIso;});
 var first=new Date(year,month,1),offset=(first.getDay()+6)%7,days=new Date(year,month+1,0).getDate();
 var cells=Math.ceil((offset+days)/7)*7,html='<div class="agenda-shell">';
 html+='<div class="agenda-top"><h3>План работ и осмотров</h3><div class="agenda-month-tools"><button type="button" onclick="calendarMoveMonth(-1)" aria-label="Предыдущий месяц">‹</button><span class="agenda-month-label">'+monthNames[month]+' '+year+'</span><button type="button" onclick="calendarMoveMonth(1)" aria-label="Следующий месяц">›</button><button type="button" onclick="calendarGoToday()">Сегодня</button></div></div>';
 html+='<div class="agenda-metrics"><div class="agenda-metric"><strong>'+overdue+'</strong><span>Просрочено</span></div><div class="agenda-metric"><strong>'+todayCount+'</strong><span>На сегодня</span></div><div class="agenda-metric"><strong>'+weekCount+'</strong><span>Задачи · 7 дней</span></div><div class="agenda-metric"><strong>'+healthDue.length+'</strong><span>Контроль здоровья</span></div></div>';
 html+='<div class="agenda-weekdays">'+weekNames.map(function(x){return '<span>'+x+'</span>';}).join('')+'</div><div class="agenda-days">';
 for(var c=0;c<cells;c++){
  var day=c-offset+1;
  if(day<1||day>days){html+='<div class="agenda-empty" aria-hidden="true"></div>';continue;}
  var iso=year+'-'+two(month+1)+'-'+two(day);
  var taskCount=active.filter(function(t){return t.due===iso;}).length;
  var inspectionCount=(data.inspections||[]).filter(function(i){return i.date===iso;}).length;
  var healthCount=healthFollowUps.filter(function(check){return check.followUpDate===iso;}).length;
  var treatmentCount=(data.treatments||[]).filter(function(t){return t.date===iso;}).length;
  var queenCount=(data.queenEvents||[]).filter(function(q){return q.date===iso;}).length;
  var weighingCount=(data.weighings||[]).filter(function(w){return w.date===iso;}).length;
  var harvestCount=(data.harvestBatches||[]).filter(function(batch){return batch.date===iso;}).length;
  var bloomCount=(data.bloomRecords||[]).filter(function(record){return record.startDate===iso||(record.endDate&&record.startDate<iso&&record.endDate>=iso);}).length;
  var classes='agenda-day'+(iso===calendarSelectedDate?' selected':'')+(iso===today?' today':'');
  html+='<button type="button" class="'+classes+'" onclick="calendarSelectDate(\''+iso+'\')" aria-pressed="'+(iso===calendarSelectedDate?'true':'false')+'" aria-label="'+day+' '+monthNames[month]+', задач '+taskCount+', осмотров '+inspectionCount+', повторных проверок '+healthCount+', обработок '+treatmentCount+', событий маток '+queenCount+', взвешиваний '+weighingCount+', партий медосбора '+harvestCount+', периодов цветения '+bloomCount+'"><span class="day-num">'+day+'</span><span class="day-marks">';
  if(taskCount)html+='<i class="agenda-dot" title="Задачи"></i>';
  if(inspectionCount)html+='<i class="agenda-dot inspect" title="Осмотры"></i>';
  if(healthCount)html+='<i class="agenda-dot health" title="Повторный контроль здоровья"></i>';
  if(treatmentCount)html+='<i class="agenda-dot treatment" title="Обработки"></i>';
  if(queenCount)html+='<i class="agenda-dot queen" title="События маток"></i>';
  if(weighingCount)html+='<i class="agenda-dot weight" title="Взвешивания"></i>';
  if(harvestCount)html+='<i class="agenda-dot harvest" title="Медосбор"></i>';
  if(bloomCount)html+='<i class="agenda-dot bloom" title="Цветение медоносов"></i>';
  html+='</span>'+(iso===today?'<span class="day-today">СЕГОДНЯ</span>':'')+'</button>';
 }
 html+='</div>';
 var selected=calendarSelectedDate,selectedDate=calendarValidISO(selected)||new Date(year,month,1);
 var hiveNames={};(data.hives||[]).forEach(function(h){hiveNames[h.id]=h.name;});
 var selectedTasks=(data.tasks||[]).filter(function(t){return t.due===selected;}).sort(function(a,b){return (a.done===b.done?0:a.done?1:-1);});
 var selectedInspections=(data.inspections||[]).filter(function(i){return i.date===selected;}).sort(function(a,b){return String(a.hiveId).localeCompare(String(b.hiveId));});
 var selectedHealthFollowUps=healthFollowUps.filter(function(c){return c.followUpDate===selected;}).sort(function(a,b){return String(a.hiveId).localeCompare(String(b.hiveId));});
 var selectedTreatments=(data.treatments||[]).filter(function(t){return t.date===selected;}).sort(function(a,b){return String(a.hiveId).localeCompare(String(b.hiveId));});
 var selectedQueenEvents=(data.queenEvents||[]).filter(function(q){return q.date===selected;}).sort(function(a,b){return String(a.hiveId).localeCompare(String(b.hiveId));});
 var selectedWeighings=(data.weighings||[]).filter(function(w){return w.date===selected;}).sort(function(a,b){return String(a.hiveId).localeCompare(String(b.hiveId));});
 var selectedHarvestBatches=(data.harvestBatches||[]).filter(function(batch){return batch.date===selected;}).sort(function(a,b){return String(a.code||'').localeCompare(String(b.code||''));});
 html+='<div class="agenda-detail"><div class="agenda-detail-head"><h4>'+selectedDate.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long',year:'numeric'})+'</h4><button type="button" class="btn small primary" onclick="calendarOpenTask()">+ Задача</button></div>';
 html+=calendarEventSection('Задачи',selectedTasks.map(calendarTaskHtml),'На эту дату задач нет.');
 var inspectionCards=[];
 selectedInspections.forEach(function(i){
  var notes=[i.framesBees!==undefined?'Пчёлы: '+i.framesBees+' рам.':'',i.framesBrood!==undefined?'Расплод: '+i.framesBrood+' рам.':'',i.honeyKg!==undefined?'Мёд: '+i.honeyKg+' кг':'',i.queen?'Матка: '+i.queen:'',i.health?'Состояние: '+i.health:'',i.weightKg!==null&&i.weightKg!==undefined&&i.weightKg!==''?'Вес: '+fmtNum(i.weightKg,1)+' кг':''].filter(Boolean);
  var actions=[calendarRecordAction('Открыть осмотр',i.id,"showTab('inspections');openInspectionModal"),calendarFamilyAction(i.hiveId)];
  inspectionCards.push(calendarEventCard(hiveNames[i.hiveId]||'Улей',notes.concat(i.notes?[i.notes]:[]),actions));
 });
 html+=calendarEventSection('Осмотры ульев',inspectionCards,'На эту дату осмотров нет.');
 var healthCards=[];
 selectedHealthFollowUps.forEach(function(check){
  var actions=[calendarRecordAction('Открыть проверку',check.id,"showTab('health');openHealthCheckModal"),calendarFamilyAction(check.hiveId)];
  healthCards.push(calendarEventCard('🩺 '+(hiveNames[check.hiveId]||'Улей'),['Повторный контроль по проверке от '+fd(check.date),check.assessment||'Без оценки',check.action||''],actions));
 });
 html+=calendarEventSection('Повторный контроль здоровья',healthCards,'Повторных проверок на эту дату нет.');
 var treatmentCards=[];
 selectedTreatments.forEach(function(t){
  var allApiary=t.hiveId==='all'||!t.hiveId;
  var details=[allApiary?'Вся пасека':(hiveNames[t.hiveId]||'Удалённый улей'),t.drug||'Препарат не указан',t.method||'',(Number(t.before)||Number(t.after))?'До: '+(Number(t.before)||0)+' · после: '+(Number(t.after)||0):'',t.notes||''];
  var actions=[calendarRecordAction('Изменить обработку',t.id,"showTab('treatments');openTreatmentModal")];
  if(!allApiary)actions.push(calendarFamilyAction(t.hiveId));
  treatmentCards.push(calendarEventCard('🛡 Обработка',details,actions));
 });
 html+=calendarEventSection('Обработки',treatmentCards,'На эту дату обработок нет.');
 var queenCards=[];
 selectedQueenEvents.forEach(function(q){
  var details=[hiveNames[q.hiveId]||'Удалённый улей',q.type||'Событие матки',q.queenYear?'Год матки: '+q.queenYear:'',q.breed?'Порода: '+q.breed:'',q.origin||'',q.notes||''];
  var actions=[calendarRecordAction('Изменить событие',q.id,"showTab('queens');openQueenEventModal"),calendarFamilyAction(q.hiveId)];
  queenCards.push(calendarEventCard('👑 Событие матки',details,actions));
 });
 html+=calendarEventSection('События маток',queenCards,'Событий маток на эту дату нет.');
 var weighingCards=[];
 selectedWeighings.forEach(function(w){
  var details=[hiveNames[w.hiveId]||'Удалённый улей',fmtNum(w.weightKg,1)+' кг',w.note||''];
  weighingCards.push(calendarEventCard('⚖ Взвешивание',details,[calendarFamilyAction(w.hiveId)]));
 });
 html+=calendarEventSection('Взвешивания',weighingCards,'На эту дату взвешиваний нет.');
 var harvestCards=[];
 selectedHarvestBatches.forEach(function(batch){
  var net=harvestNetKg(batch);
  var details=[batch.code||'Партия медосбора',hiveNames[batch.hiveId]||(batch.hiveId?'Удалённый улей':'Вся пасека'),batch.source||'Источник не указан','Чистый вес: '+fmtNum(net,2)+' кг',batch.quality&&batch.quality!=='Не оценивалось'?'Качество: '+batch.quality:'',batch.notes||''];
  var actions=[calendarRecordAction('Открыть партию',batch.id,"showTab('harvest');openHarvestBatchModal"),calendarFamilyAction(batch.hiveId)];
  harvestCards.push(calendarEventCard('🍯 Медосбор',details,actions));
 });
 html+=calendarEventSection('Медосбор и партии',harvestCards,'Партий медосбора на эту дату нет.');
 var bloomCards=[];
 (data.bloomRecords||[]).filter(function(record){return record.startDate===selected||(record.endDate&&record.startDate<selected&&record.endDate>=selected);}).forEach(function(record){
  var detail=[record.stage||'Наблюдение',record.startDate&&record.endDate?'Период: '+fd(record.startDate)+' — '+fd(record.endDate):'Дата наблюдения: '+fd(record.startDate),record.location||'',record.notes||''];
  var actions=[calendarRecordAction('Изменить наблюдение',record.id,"showTab('nature');openBloomRecordForm")];
  bloomCards.push(calendarEventCard('🌼 '+(record.plant||'Медонос'),detail,actions));
 });
 html+=calendarEventSection('Медоносы и цветение',bloomCards,'Записей о цветении на эту дату нет.');
 html+='<div class="agenda-actions"><button type="button" class="btn small" onclick="showTab(\'inspections\')">Журнал осмотров</button><button type="button" class="btn small" onclick="showTab(\'treatments\')">Журнал обработок</button><button type="button" class="btn small" onclick="showTab(\'queens\')">История маток</button><button type="button" class="btn small" onclick="showTab(\'harvest\')">Партии мёда</button></div>';
 html+='<div class="agenda-legend"><span><i class="agenda-dot"></i> Задачи</span><span><i class="agenda-dot inspect"></i> Осмотры</span><span><i class="agenda-dot health"></i> Контроль</span><span><i class="agenda-dot treatment"></i> Обработки</span><span><i class="agenda-dot queen"></i> Матки</span><span><i class="agenda-dot weight"></i> Вес</span><span><i class="agenda-dot harvest"></i> Медосбор</span><span><i class="agenda-dot bloom"></i> Цветение</span></div>';
 var notificationState=typeof Notification==='undefined'?'недоступны в этом браузере':Notification.permission==='granted'?'включены':Notification.permission==='denied'?'запрещены браузером':'не включены';
 html+='<div class="agenda-notice"><span>🔔 Напоминания браузера: '+notificationState+'. Они срабатывают, пока приложение открыто.</span>'+(typeof Notification!=='undefined'&&Notification.permission!=='granted'&&Notification.permission!=='denied'?'<button type="button" onclick="enableCalendarNotifications()">Включить</button>':'')+'</div>';
 html+='</div></div>';
 return html;
}

function renderCalendarPlanner(){
 var el=document.getElementById('calendarPlanner');if(el)el.innerHTML=calendarPlannerHtml();
}

function calSection(icon,title,items){
 var list=Array.isArray(items)?items:[];
 var rows=list.map(function(item){return '<li>'+esc(item)+'</li>';}).join('');
 if(!rows)rows='<li>Нет записей для этого раздела.</li>';
 return '<div class="cal-section"><h3><span class="badge">'+esc(icon)+'</span>'+esc(title)+'</h3><ul class="cal-list">'+rows+'</ul></div>';
}

function renderCalendar(){
 var monthInput=document.getElementById('calendarMonth');
 var info=document.getElementById('calendarInfo');
 if(!monthInput||!info)return;
 var validView=calendarValidISO(localISO(new Date(calendarViewDate.getFullYear(),calendarViewDate.getMonth(),1)));
 if(!validView){calendarViewDate=new Date();calendarSelectedDate=todayISO();}
 var m=calendarViewDate.getMonth()+1;monthInput.value=String(m);
 if(!calendarValidISO(calendarSelectedDate)||calendarValidISO(calendarSelectedDate).getFullYear()!==calendarViewDate.getFullYear()||calendarValidISO(calendarSelectedDate).getMonth()!==calendarViewDate.getMonth()){
  calendarSelectedDate=localISO(calendarViewDate);
 }
 var d=calData[m];if(!d)return;
 var nowM=new Date().getMonth()+1,strip='';
 for(var i=1;i<=12;i++){
  strip+='<button type="button" class="cal-month'+(i===m?' active':'')+(i===nowM&&calendarViewDate.getFullYear()===new Date().getFullYear()?' now':'')+'" onclick="setCalendarMonth('+i+')" aria-pressed="'+(i===m?'true':'false')+'"><span class="ic">'+calIcs[i-1]+'</span><span class="nm">'+calShort[i-1]+'</span></button>';
 }
 var theme=calSeasons[d.season]||calSeasons['Зима'];
 var hero='<div class="cal-hero" style="background:'+theme.grad+'"><span class="season">'+theme.ic+' '+d.season+'</span><h2>'+calNames[m-1]+' — '+d.short+'</h2><p>'+d.sum+'</p><div class="cal-focus">'+d.focus.map(function(f){return '<span>'+esc(f)+'</span>';}).join('')+'</div></div>';
 var html=hero+'<div class="cal-months">'+strip+'</div>'+
  calSection('🔬','Что происходит в улье',d.bio)+
  '<div class="cal-section"><h3><span class="badge">🛠</span>Работы на пасеке</h3><ul class="cal-list">'+d.work.map(function(x){return '<li>'+esc(x)+' <button type="button" class="add-task" onclick="addTaskFromCalendar(this)">+ В задачи</button></li>';}).join('')+'</ul></div>'+
  calSection('🩺','Здоровье и контроль',d.health)+
  '<div class="cal-tip"><b>💡 Совет:</b> '+esc(d.tip)+'</div>';
 renderCalendarPlanner();info.innerHTML=html;
}
