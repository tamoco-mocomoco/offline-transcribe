// マイクの許可をもらうだけのページ。許可は拡張ごとに残るので、あとはサイドパネルからマイクを使える
const msg = document.getElementById('msg');
document.getElementById('ok').onclick = async () => {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    msg.textContent = '許可しました。このタブは閉じて、サイドパネルでもう一度録音を押してください。';
  } catch (e) {
    msg.textContent = `許可されませんでした (${e.name})。アドレスバーの左のアイコンから、マイクを「許可」にできます。`;
  }
};
