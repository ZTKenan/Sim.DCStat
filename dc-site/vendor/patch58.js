'use strict';
// 记录点按钮：在泳道与积分分布模式禁用并置灰，其余模式恢复可用；泳道选中描边改到逐格色块之后，避免只画出残边。
module.exports = function (api) {
    const replace = api.replace;
    replace(
        "    function refreshDefLeftBtn() {\n        window.__dcRefreshDefLeftBtn = refreshDefLeftBtn;\n        if (!defLeftBtn) return;",
        "    function refreshDefLeftBtn() {\n        window.__dcRefreshDefLeftBtn = refreshDefLeftBtn;\n        if (!defLeftBtn) return;\n        var dcTickable0 = (viewMode !== 'bars' && viewMode !== 'pie');\n        defLeftBtn.disabled = !dcTickable0;\n        defLeftBtn.setAttribute('aria-disabled', dcTickable0 ? 'false' : 'true');\n        defLeftBtn.style.opacity = dcTickable0 ? '' : '.55';\n        defLeftBtn.style.filter = dcTickable0 ? '' : 'grayscale(1)';\n        defLeftBtn.style.cursor = dcTickable0 ? '' : 'not-allowed';\n        defLeftBtn.style.pointerEvents = dcTickable0 ? '' : 'none';",
        'record point button disabled in bars/pie'
    );
    replace(
        "        } else if (!tickable) {\n            defLeftBtn.textContent = '记录点不可用';\n            defLeftBtn.style.color = 'var(--muted-dim,#5c5546)';\n            defLeftBtn.title = '泳道/积分分布模式不使用时间轴记录点。';\n        } else {",
        "        } else if (!tickable) {\n            defLeftBtn.textContent = '记录点不可用';\n            defLeftBtn.style.color = 'var(--muted-dim,#5c5546)';\n            defLeftBtn.style.opacity = '.55';\n            defLeftBtn.title = '泳道/积分分布模式不使用时间轴记录点。';\n        } else {",
        'record point button grey in unavailable modes'
    );
    replace(
        "            if (isPicked) { ctx.strokeStyle = dcCv('text'); ctx.lineWidth = 1.2; ctx.beginPath(); if (dcRound) ctx.roundRect(left, cy - barH / 2, w, barH, Math.min(barH / 2, 6)); else ctx.rect(left, cy - barH / 2, w, barH); ctx.stroke(); }",
        "            // 选中描边在逐格色块完成后绘制，避免被色块覆盖或残缺。",
        'move swimlane selected outline after cells'
    );
    replace(
        "            // 右端数值\n            ctx.font = '9px system-ui, sans-serif';",
        "            if (isPicked) { ctx.strokeStyle = dcCv('text'); ctx.lineWidth = 1.2; ctx.beginPath(); if (dcRound) ctx.roundRect(left, cy - barH / 2, w, barH, Math.min(barH / 2, 6)); else ctx.rect(left, cy - barH / 2, w, barH); ctx.stroke(); }\n            // 右端数值\n            ctx.font = '9px system-ui, sans-serif';",
        'draw swimlane selected outline after filled cells'
    );
};