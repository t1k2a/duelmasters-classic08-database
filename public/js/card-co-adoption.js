let cardCoAdoptionRequest;
let observedCoAdoption;

const coAdoptionObserver = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(entries => {
        const exposure = observedCoAdoption;
        if (exposure && !document.hidden &&
            entries.some(entry => entry.target === exposure.section && entry.isIntersecting)) {
            reportCoAdoptionView(exposure);
        }
    })
    : null;

function reportCoAdoptionView(exposure) {
    if (exposure.viewed || !exposure.section.isConnected) return;
    exposure.viewed = window.trackGrowthEvent?.('card_co_adoption_view', {
        card_id: exposure.cardId,
    }) === true;
    if (exposure.viewed) coAdoptionObserver?.unobserve(exposure.section);
}

function refreshCoAdoptionObservation() {
    if (!coAdoptionObserver || document.hidden || !observedCoAdoption?.section.isConnected || observedCoAdoption.viewed) return;
    coAdoptionObserver.unobserve(observedCoAdoption.section);
    coAdoptionObserver.observe(observedCoAdoption.section);
}

window.addEventListener('analytics-consent-granted', refreshCoAdoptionObservation);
document.addEventListener('visibilitychange', refreshCoAdoptionObservation);

async function renderCardCoAdoption(cardId) {
    coAdoptionObserver?.disconnect();
    observedCoAdoption = undefined;
    const section = document.getElementById('card-co-adoption');

    if (!section) return;
    section.hidden = true;
    section.replaceChildren();

    try {
        cardCoAdoptionRequest ??= fetch('./data/card-co-adoption.json')
            .then(response => response.ok ? response.json() : null)
            .catch(() => null);

        const summaries = await cardCoAdoptionRequest;
        if (!summaries) {
            cardCoAdoptionRequest = undefined;
            return;
        }

        const data = summaries[cardId];
        if (!section.isConnected || !Array.isArray(data?.popular) || !data.popular.length) return;

        const exposure = { section, cardId, viewed: false };

        const content = document.createDocumentFragment();
        const headingClass = 'text-sm font-bold text-gray-900 dark:text-slate-100';
        const secondaryClass = 'text-xs text-gray-500 dark:text-slate-400';

        function textElement(tag, text, className) {
            const element = document.createElement(tag);
            element.textContent = text;
            element.className = className;
            return element;
        }

        function appendCard(card, isAboveAverage = false) {
            const coRatio = data.targetRecipeCount > 0 ? card.coCount / data.targetRecipeCount : 0;
            const overallRatio = data.recipeCount > 0 ? card.overallCount / data.recipeCount : 0;
            const coRate = (coRatio * 100).toFixed(1);
            const overallRate = (overallRatio * 100).toFixed(1);
            const cardPath = encodeURIComponent(card.cardId);
            const link = document.createElement('a');
            link.href = `./?id=${cardPath}`;
            link.className = 'group -mx-1.5 flex items-center gap-3 rounded-lg p-1.5 transition-colors hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-slate-800';
            function reportClick() {
                reportCoAdoptionView(exposure);
                window.trackGrowthEvent?.('card_co_adoption_click', {
                    card_id: cardId,
                    candidate_card_id: card.cardId,
                });
            }
            link.addEventListener('click', event => {
                reportClick();
                if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey &&
                    !event.shiftKey && !event.altKey && window.openRelatedCard?.(card.cardId)) {
                    event.preventDefault();
                }
            });
            link.addEventListener('auxclick', event => {
                if (event.button === 1) reportClick();
            });
            link.setAttribute('aria-label', `${card.name} の詳細を見る（採用率 ${coRate}%）`);

            const image = document.createElement('img');
            image.alt = card.name;
            image.width = 52;
            image.height = 72;
            // 候補は最大3枚。詳細を開いたら、スクロールに先行して取得する。
            image.loading = 'eager';
            image.decoding = 'async';
            image.className = 'h-[72px] w-[52px] shrink-0 rounded bg-gray-100 shadow-sm ring-1 ring-gray-200 transition-transform group-hover:scale-105 motion-reduce:transform-none motion-reduce:transition-none dark:bg-slate-800 dark:ring-slate-600';
            image.style.objectFit = 'contain';
            image.addEventListener('error', () => {
                const fallback = textElement('span', card.name, 'w-[52px] shrink-0 break-words text-xs text-indigo-700 dark:text-indigo-200');
                image.replaceWith(fallback);
            }, { once: true });
            image.src = `https://dm.takaratomy.co.jp/wp-content/card/cardimage/${cardPath}.jpg`;

            const stats = document.createElement('div');
            stats.className = 'min-w-0 flex-1 space-y-0.5';
            const main = document.createElement('div');
            main.className = 'flex flex-wrap items-baseline gap-x-1.5 gap-y-1';

            if (isAboveAverage && overallRatio > 0) {
                const multiplier = (coRatio / overallRatio).toFixed(1);
                main.append(textElement('span', `全体の ${multiplier}倍`,
                    'inline-block whitespace-nowrap rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200'));
            }
            const rateAndCount = document.createElement('span');
            rateAndCount.className = 'inline-flex flex-wrap items-baseline gap-x-1.5';
            rateAndCount.append(
                textElement('span', `採用率 ${coRate}%`, 'text-sm font-semibold text-gray-900 dark:text-slate-100'),
                textElement('span', `(${card.coCount.toLocaleString('ja-JP')}件)`, secondaryClass),
            );
            main.append(rateAndCount);

            const comparison = isAboveAverage ? `${overallRate}% → ${coRate}%` : `${overallRate}%`;
            stats.append(main, textElement('p', `全体平均: ${comparison}`, secondaryClass));
            const chevron = textElement('span', '›',
                'shrink-0 text-xl leading-none text-gray-400 group-hover:text-indigo-600 dark:text-slate-400 dark:group-hover:text-indigo-300');
            chevron.setAttribute('aria-hidden', 'true');
            link.append(image, stats, chevron);
            content.append(link);
        }

        content.append(
            textElement('h2', 'よく一緒に採用されるカード', headingClass),
            textElement('p', `このカード入りの ${data.targetRecipeCount.toLocaleString('ja-JP')} デッキでの採用傾向`, secondaryClass),
            textElement('p', '「採用率」はこのカード入りのデッキ、「全体平均」は集計対象の全デッキでの割合です。',
                `${secondaryClass} leading-relaxed`),
        );
        for (const card of data.popular) appendCard(card);

        if (data.aboveAverage) {
            content.append(textElement('h3', 'このカード入りで採用率が跳ねるカード',
                `${headingClass} mt-3 border-t border-gray-100 pt-3 dark:border-slate-700`));
            appendCard(data.aboveAverage, true);
        }

        content.append(textElement('p', '収録レシピでの採用傾向であり、勝率・相性を示すものではありません。',
            `${secondaryClass} pt-1 leading-relaxed`));
        section.replaceChildren(content);
        section.hidden = false;
        observedCoAdoption = exposure;
        coAdoptionObserver?.observe(section);
    } catch {
        // 表示できないデータの場合は、共採用欄を非表示のままにする。
    }
}
