/* Пасека PRO — фенологический журнал, погода и помощник по записям.
 * Uses the classic-script globals provided by index.html; functions run after the app bootstrap.
 */

function natureWeatherKey(){return String(lsGet(WEATHER_KEY)||'').trim();}

function natureWeatherCache(){
 try{var raw=lsGet(WEATHER_CACHE_KEY);return raw?JSON.parse(raw):null;}catch(e){return null;}
}

function natureDateLabel(iso){
 if(!iso)return '—';
 var d=calendarValidISO(iso);return d?d.toLocaleDateString('ru-RU'):'—';
}

function renderNatureWeather(cache,stale,message){
 var host=document.getElementById('natureWeatherView');if(!host)return;
 if(!cache||!cache.payload||!cache.payload.current||!cache.payload.forecast){
  host.innerHTML='<div class="nature-empty">'+esc(message||'Пока нет сохранённого прогноза. Сохрани место пасеки и загрузи погоду при подключении к интернету.')+'</div>';return;
 }
 var payload=cache.payload,current=payload.current,days=payload.forecast.forecastday||[],place=payload.location||{};
 var currentHtml='<div class="nature-current"><div><small>СЕЙЧАС · '+esc(place.name||cache.location||'Пасека')+'</small><strong>'+fmtNum(current.temp_c,0)+' °C</strong><span>'+esc(current.condition&&current.condition.text||'Условия не указаны')+'</span></div>'+
  '<div class="nature-current-facts"><span>Ощущается <b>'+fmtNum(current.feelslike_c,0)+' °C</b></span><span>Ветер <b>'+fmtNum(current.wind_kph,0)+' км/ч</b></span><span>Влажность <b>'+fmtNum(current.humidity,0)+'%</b></span><span>Осадки <b>'+fmtNum(current.precip_mm,1)+' мм</b></span></div></div>';
 var dayHtml=days.map(function(item){
  var day=item.day||{};
  return '<div class="nature-weather-day"><b>'+esc(natureDateLabel(item.date))+'</b><span>'+esc(day.condition&&day.condition.text||'—')+'</span><strong>'+fmtNum(day.maxtemp_c,0)+'° / '+fmtNum(day.mintemp_c,0)+'°</strong><small>Дождь '+fmtNum(day.daily_chance_of_rain,0)+'% · ветер до '+fmtNum(day.maxwind_kph,0)+' км/ч</small></div>';
 }).join('');
 var updated=cache.savedAt?new Date(cache.savedAt).toLocaleString('ru-RU'):'время не указано';
 host.innerHTML=currentHtml+'<div class="nature-weather-days">'+(dayHtml||'<div class="nature-empty">Прогноз на дни не получен.</div>')+'</div><div class="nature-weather-updated">'+(stale?'Офлайн · ':'')+'Получено: '+esc(updated)+(message?' · '+esc(message):'')+'</div>';
}

function renderNatureHelper(){
 var host=document.getElementById('natureHelper');if(!host)return;
 var today=todayISO(),open=(data.tasks||[]).filter(function(task){return !task.done;});
 var overdue=open.filter(function(task){return task.due&&task.due<today;});
 var due=open.filter(function(task){return task.due===today;});
 var care=typeof buildApiaryCareSummary==='function'?buildApiaryCareSummary():{rows:[]};
 var blooms=(data.bloomRecords||[]),year=today.slice(0,4);
 var thisYear=blooms.filter(function(item){return String(item.startDate||'').slice(0,4)===year;});
 var cache=natureWeatherCache(),items=[];
 if(overdue.length)items.push({kind:'urgent',title:'Есть просроченные дела',text:overdue.length+' задач требуют проверки сроков.',action:'showTab(\'tasks\')',button:'Открыть задачи'});
 if(due.length)items.push({kind:'attention',title:'Работа на сегодня',text:'На сегодня запланировано '+due.length+' задач.',action:'showTab(\'calendar\')',button:'Открыть календарь'});
 if(care.rows&&care.rows.length)items.push({kind:'attention',title:'Семьи с отметками',text:'В журнале '+care.rows.length+' семей с сигналами по сохранённым наблюдениям.',action:'showTab(\'hives\')',button:'Открыть семьи'});
 if(!thisYear.length)items.push({kind:'routine',title:'Начни фенологический журнал',text:'Запиши первое фактическое наблюдение цветения в своём районе.',action:'openBloomRecordForm()',button:'Добавить медонос'});
 if(cache&&cache.payload&&cache.payload.current){
  var cur=cache.payload.current;
  items.push({kind:'routine',title:'Последняя погода',text:fmtNum(cur.temp_c,0)+' °C · '+String(cur.condition&&cur.condition.text||'условия не указаны')+'. Проверь условия непосредственно на пасеке.',action:'refreshNatureWeather()',button:'Обновить прогноз'});
 }
 if(!items.length)items.push({kind:'clear',title:'По текущим записям срочных сигналов нет',text:'Продолжай вносить осмотры, задачи и наблюдения — подсказки обновятся автоматически.',action:'showTab(\'calendar\')',button:'К календарю'});
 host.innerHTML='<div class="nature-helper-head"><div><small>ПОМОЩНИК ПО ЗАПИСЯМ</small><h3>На что обратить внимание</h3></div><span>'+items.length+'</span></div><div class="nature-helper-list">'+items.map(function(item){
  return '<div class="nature-helper-item '+item.kind+'"><div><b>'+esc(item.title)+'</b><p>'+esc(item.text)+'</p></div><button type="button" onclick="'+item.action+'">'+esc(item.button)+'</button></div>';
 }).join('')+'</div><div class="nature-helper-note">Подсказки формируются только из твоих задач, наблюдений и сохранённого прогноза. Это не диагноз и не автоматическое назначение работ.</div>';
}

function renderBloomRecords(){
 var host=document.getElementById('bloomRecordsList');if(!host)return;
 var rows=(data.bloomRecords||[]).slice().sort(function(a,b){return String(b.startDate||'').localeCompare(String(a.startDate||''));});
 if(!rows.length){host.innerHTML='<div class="nature-empty">Наблюдений пока нет. Добавь медонос и отмечай реальные даты начала и окончания цветения.</div>';return;}
 var today=todayISO();
 host.innerHTML='<div class="nature-bloom-list">'+rows.map(function(record){
  var status=record.stage||'Наблюдение';
  if(record.stage!=='Завершено'&&record.endDate&&record.endDate<today)status='Период по датам завершён';
  else if(record.startDate>today)status='Запланированное наблюдение';
  else if(record.startDate<=today&&(!record.endDate||record.endDate>=today))status='Период по датам идёт';
  return '<article class="nature-bloom-row"><div class="nature-bloom-row-top"><div><b>'+esc(record.plant||'Медонос')+'</b><small>'+esc(record.location||'Место не указано')+'</small></div><span>'+esc(status)+'</span></div><div class="nature-bloom-dates">'+esc(natureDateLabel(record.startDate))+' — '+esc(record.endDate?natureDateLabel(record.endDate):'окончание не указано')+'</div>'+(record.notes?'<p>'+esc(record.notes)+'</p>':'')+'<div class="nature-bloom-row-actions"><button type="button" class="btn small" data-record="'+esc(record.id)+'" onclick="openBloomRecordForm(this.dataset.record)">Изменить</button><button type="button" class="btn small danger" data-record="'+esc(record.id)+'" onclick="deleteBloomRecord(this.dataset.record)">Удалить</button></div></article>';
 }).join('')+'</div>';
}

function renderNature(){
 var locationInput=document.getElementById('natureLocation');
 if(locationInput)locationInput.value=data.apiaryLocation&&data.apiaryLocation.query||'';
 var keyStatus=document.getElementById('natureWeatherKeyStatus');
 if(keyStatus)keyStatus.innerHTML=natureWeatherKey()?'Ключ сохранён только в этом браузере. Для второго устройства его нужно добавить там отдельно.':'Ключ не задан. Он хранится только в этом браузере и не включается в резервные копии или синхронизацию. <a href="https://www.weatherapi.com/pricing" target="_blank" rel="noopener">Получить API-ключ ↗</a>';
 var cache=natureWeatherCache();
 renderNatureWeather(cache,!!(cache&&(!navigator.onLine||Date.now()-Date.parse(cache.savedAt||'')>3*60*60*1000)));
 renderBloomRecords();renderNatureHelper();
}

function saveNatureWeatherSettings(){
 var locationInput=document.getElementById('natureLocation'),keyInput=document.getElementById('natureWeatherKey');
 var location=locationInput?locationInput.value.trim():'',key=keyInput?keyInput.value.trim():'';
 if(!location){toast('Укажи населённый пункт пасеки');return;}
 if(key){
  if(key.length<8){toast('Проверь API-ключ WeatherAPI.com');return;}
  if(!lsSet(WEATHER_KEY,key)){toast('Не удалось сохранить ключ в этом браузере');return;}
 }
 data.apiaryLocation={query:location,label:location};
 if(!save())return;
 if(keyInput)keyInput.value='';
 renderNature();toast(key?'Настройки сохранены. Загружаю прогноз…':'Место пасеки сохранено');
 if(natureWeatherKey())refreshNatureWeather();
}

function clearNatureWeatherKey(){
 lsDel(WEATHER_KEY);
 var input=document.getElementById('natureWeatherKey');if(input)input.value='';
 var status=document.getElementById('natureWeatherKeyStatus');if(status)status.innerHTML='Ключ удалён с этого устройства. Сохранённый прогноз остаётся доступен офлайн. <a href="https://www.weatherapi.com/pricing" target="_blank" rel="noopener">Получить новый ключ ↗</a>';
}

async function refreshNatureWeather(){
 var key=natureWeatherKey(),location=data.apiaryLocation&&data.apiaryLocation.query;
 if(!key){toast('Сначала добавь API-ключ WeatherAPI.com');return;}
 if(!location){toast('Сначала укажи населённый пункт пасеки');return;}
 var host=document.getElementById('natureWeatherView');if(host)host.innerHTML='<div class="nature-empty">Загружаю свежий прогноз…</div>';
 try{
  var url='https://api.weatherapi.com/v1/forecast.json?key='+encodeURIComponent(key)+'&q='+encodeURIComponent(location)+'&days=3&aqi=no&alerts=no&lang=ru';
  var response=await fetch(url,{method:'GET',headers:{Accept:'application/json'}});
  var payload=await response.json();
  if(!response.ok||payload.error)throw new Error(payload.error&&payload.error.message||('WeatherAPI HTTP '+response.status));
  if(!payload.current||!payload.forecast||!Array.isArray(payload.forecast.forecastday))throw new Error('Сервис вернул неполный прогноз');
  var cache={location:location,savedAt:new Date().toISOString(),payload:payload};
  if(!lsSet(WEATHER_CACHE_KEY,JSON.stringify(cache)))throw new Error('Не удалось сохранить кэш прогноза');
  renderNatureWeather(cache,false);renderNatureHelper();toast('Прогноз обновлён');
 }catch(error){
  var old=natureWeatherCache();
  renderNatureWeather(old,!!old,error&&error.message?error.message:'Не удалось получить прогноз');
  toast(old?'Показан последний сохранённый прогноз':'Погода пока недоступна');
 }
}

function openBloomRecordForm(id){
 editingBloomRecordId=id||null;
 var record=id?(data.bloomRecords||[]).find(function(item){return item.id===id;}):null;
 if(id&&!record){toast('Наблюдение не найдено');return;}
 document.getElementById('bloomPlant').value=record?record.plant:'';
 document.getElementById('bloomStage').value=record?record.stage:'Наблюдение';
 document.getElementById('bloomStart').value=record?record.startDate:todayISO();
 document.getElementById('bloomEnd').value=record?record.endDate:'';
 document.getElementById('bloomPlace').value=record?record.location:'';
 document.getElementById('bloomNotes').value=record?record.notes:'';
 document.getElementById('bloomRecordForm').style.display='block';
 document.getElementById('bloomPlant').focus();
}

function closeBloomRecordForm(){
 var form=document.getElementById('bloomRecordForm');if(form)form.style.display='none';
 editingBloomRecordId=null;
}

function saveBloomRecord(){
 var plant=document.getElementById('bloomPlant').value.trim();
 var startDate=document.getElementById('bloomStart').value;
 var endDate=document.getElementById('bloomEnd').value;
 if(!plant){toast('Укажи название медоноса');return;}
 if(!calendarValidISO(startDate)){toast('Укажи корректную дату начала наблюдения');return;}
 if(endDate&&(!calendarValidISO(endDate)||endDate<startDate)){toast('Дата окончания не может быть раньше начала');return;}
 var record={
  plant:plant,startDate:startDate,endDate:endDate,
  stage:document.getElementById('bloomStage').value,
  location:document.getElementById('bloomPlace').value.trim(),
  notes:document.getElementById('bloomNotes').value.trim()
 };
 if(editingBloomRecordId){
  var existing=(data.bloomRecords||[]).find(function(item){return item.id===editingBloomRecordId;});
  if(!existing){toast('Наблюдение не найдено');return;}
  Object.assign(existing,record);
 }else{
  record.id='bl'+Math.random().toString(36).substr(2,9);
  record.createdAt=new Date().toISOString();
  if(!Array.isArray(data.bloomRecords))data.bloomRecords=[];
  data.bloomRecords.push(record);
 }
 if(!save())return;
 closeBloomRecordForm();renderBloomRecords();renderNatureHelper();toast('Наблюдение о цветении сохранено');
}

function deleteBloomRecord(id){
 var record=(data.bloomRecords||[]).find(function(item){return item.id===id;});if(!record)return;
 if(!confirm('Удалить наблюдение «'+record.plant+'»?'))return;
 data.bloomRecords=data.bloomRecords.filter(function(item){return item.id!==id;});
 if(!save())return;
 renderBloomRecords();renderNatureHelper();toast('Наблюдение удалено');
}

function exportBloomRecordsCSV(){
 var csv=BOM+'Медонос,Дата начала,Дата окончания,Фаза,Место,Наблюдения\n';
 (data.bloomRecords||[]).slice().sort(function(a,b){return String(a.startDate||'').localeCompare(String(b.startDate||''));}).forEach(function(item){
  csv+=[item.plant,item.startDate,item.endDate,item.stage,item.location,item.notes].map(csvCell).join(',')+'\n';
 });
 var blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob);
 var a=document.createElement('a');a.href=url;a.download='paseka-medonosy.csv';a.click();
 setTimeout(function(){URL.revokeObjectURL(url);},1000);
}
