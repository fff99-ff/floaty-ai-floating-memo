// 中文注释：把 1920x1080 舞台按窗口比例整体缩放，保证任何屏幕都能保持 16:9
(function(){
  const stage = document.querySelector('.deck-stage');
  function fit(){
    const w = window.innerWidth, h = window.innerHeight;
    const s = Math.min(w/1920, h/1080);
    stage.style.transform = 'translate('+((w-1920*s)/2)+'px,'+((h-1080*s)/2)+'px) scale('+s+')';
  }
  window.addEventListener('resize', fit); fit();
  document.querySelector('.slide').classList.add('active');
})();
