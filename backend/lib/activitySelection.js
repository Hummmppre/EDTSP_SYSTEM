// A selection is the product of the two visible lists minus explicit exceptions.
// Empty traineeIds means the (possibly null) existing owner of each cow.
function parseSelection(selection) {
    const id = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && value.toLowerCase();
    const ids = values => Array.isArray(values) && values.every(id) && [...new Set(values.map(id))];
    const cowIds = ids(selection?.cowIds);
    const traineeIds = ids(selection?.traineeIds);
    if (!cowIds?.length || !traineeIds || !Array.isArray(selection.excludedPairs)) return null;
    const excluded = new Set();
    for (const pair of selection.excludedPairs) {
        const cow = id(pair?.cowId), trainee = id(pair?.traineeId);
        if (!cowIds.includes(cow) || !traineeIds.includes(trainee)) return null;
        excluded.add(`${cow}:${trainee}`);
    }
    if (excluded.size && excluded.size === cowIds.length * traineeIds.length) return null;
    const requestId = selection.requestId;
    if (typeof requestId !== 'string' || !/^[a-f\d]{32}$/i.test(requestId)) return null;
    return { cowIds, traineeIds, excluded, requestId: requestId.toLowerCase() };
}
module.exports = { parseSelection };
