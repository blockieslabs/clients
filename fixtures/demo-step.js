exports.step = function (snapshot) {
  var next = (typeof snapshot.state === "number" ? snapshot.state : 0) + 1;
  return {
    state: next,
    publish: { count: next },
    wait: { reason: "inbox" }
  };
};
