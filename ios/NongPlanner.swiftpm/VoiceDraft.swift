import UIKit
import AVFoundation
import Speech

// Audio buffers arrive on the audio thread, never on the view controller's actor.
private func captureAudio(_ input:AVAudioInputNode, _ format:AVAudioFormat,
                          _ request:SFSpeechAudioBufferRecognitionRequest) {
    input.installTap(onBus:0,bufferSize:1024,format:format){ buffer,_ in request.append(buffer) }
}

@MainActor
final class VoiceDraft:UIViewController {
    private let transcript=UITextView()
    private let note=UILabel()
    private let use=UIButton(type:.system)
    private let stop=UIButton(type:.system)
    private let engine=AVAudioEngine()
    private var recognizer:SFSpeechRecognizer?
    private var request:SFSpeechAudioBufferRecognitionRequest?
    private var recognition:SFSpeechRecognitionTask?
    private var timer:Task<Void,Never>?
    private var active=false
    private var tapped=false
    private var started=false
    private var finished=false
    private var finalizing=false
    private var result:((Object)->Void)?
    init(completion:@escaping(Object)->Void) {
        result=completion
        super.init(nibName:nil,bundle:nil)
        modalPresentationStyle = .formSheet
        preferredContentSize=CGSize(width:510,height:380)
        isModalInPresentation=true
    }
    required init?(coder:NSCoder){fatalError()}
    override func viewDidLoad(){
        super.viewDidLoad()
        overrideUserInterfaceStyle = .light
        view.backgroundColor=UIColor(red:0.99,green:0.98,blue:0.96,alpha:1)
        let title=UILabel()
        title.text="语音转文字"
        title.font = .systemFont(ofSize:23,weight:.semibold)
        note.numberOfLines=0
        note.font = .systemFont(ofSize:14)
        note.textColor = .secondaryLabel
        note.text="正在准备本机普通话听写…"
        transcript.isEditable=false
        transcript.font = .systemFont(ofSize:18)
        transcript.textContainerInset=UIEdgeInsets(top:14,left:12,bottom:14,right:12)
        transcript.layer.cornerRadius=14
        transcript.backgroundColor = .white
        let cancel=UIButton(type:.system)
        cancel.setTitle("取消",for:.normal)
        cancel.addAction(UIAction{[weak self] _ in self?.finish("")},for:.touchUpInside)
        stop.setTitle("停止听写",for:.normal)
        stop.addAction(UIAction{[weak self] _ in self?.stopRecording()},for:.touchUpInside)
        stop.isEnabled=false
        use.configuration = .filled()
        use.setTitle("填入草稿",for:.normal)
        use.isEnabled=false
        use.addAction(UIAction{[weak self] _ in
            guard let self else{return}
            self.finish(self.transcript.text)
        },for:.touchUpInside)
        let actions=UIStackView(arrangedSubviews:[cancel,stop,use])
        actions.tintColor=UIColor(red:0.52,green:0.27,blue:0.22,alpha:1)
        actions.distribution = .fillEqually
        let stack=UIStackView(arrangedSubviews:[title,note,transcript,actions])
        stack.axis = .vertical;stack.spacing=14
        stack.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(stack)
        let area=view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo:area.topAnchor,constant:22),
            stack.bottomAnchor.constraint(equalTo:area.bottomAnchor,constant:-20),
            stack.leadingAnchor.constraint(equalTo:area.leadingAnchor,constant:20),
            stack.trailingAnchor.constraint(equalTo:area.trailingAnchor,constant:-20),
            actions.heightAnchor.constraint(equalToConstant:45)
        ])
        NotificationCenter.default.addObserver(self,selector:#selector(interrupted),name:UIApplication.didEnterBackgroundNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(interrupted),name:AVAudioSession.interruptionNotification,object:nil)
    }
    override func viewDidAppear(_ animated:Bool){
        super.viewDidAppear(animated)
        guard !started else{return}
        started=true
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["NONG_SMOKE"] != nil {
            show("周五整理读书笔记")
            end("模拟听写")
            DispatchQueue.main.asyncAfter(deadline:.now()+0.45){[weak self] in self?.use.sendActions(for:.touchUpInside)}
            return
        }
        #endif
        Task { [weak self] in await self?.start() }
    }
    override func viewDidDisappear(_ animated:Bool){
        super.viewDidDisappear(animated)
        if result != nil {end("");deliver("")}
    }
    private func start() async {
        guard let speech=SFSpeechRecognizer(locale:Locale(identifier:"zh-CN")),speech.supportsOnDeviceRecognition else {
            end("本机暂不支持普通话离线识别。请取消并使用系统键盘听写。");return
        }
        let allowed=await withCheckedContinuation { (c:CheckedContinuation<Bool,Never>) in
            SFSpeechRecognizer.requestAuthorization{status in c.resume(returning:status == .authorized)}
        }
        guard !finished else{return}
        guard allowed else {end("请在系统设置中允许语音识别，或取消后使用键盘听写。");return}
        let microphone=await AVAudioApplication.requestRecordPermission()
        guard !finished else{return}
        guard microphone else {end("请在系统设置中允许麦克风访问。");return}
        guard speech.isAvailable,UIApplication.shared.applicationState != .background else {
            end("本机听写暂时不可用，请取消后重试或使用键盘听写。");return
        }
        do {
            let session=AVAudioSession.sharedInstance()
            try session.setCategory(.record,mode:.measurement)
            try session.setActive(true)
            active=true
            let input=engine.inputNode
            let format=input.outputFormat(forBus:0)
            guard format.channelCount>0,format.sampleRate>0 else {end("没有可用麦克风，请检查音频设备。");return}
            let req=SFSpeechAudioBufferRecognitionRequest()
            req.requiresOnDeviceRecognition=true
            req.shouldReportPartialResults=true
            req.addsPunctuation=true
            request=req;recognizer=speech
            recognition=speech.recognitionTask(with:req){ [weak self] value,error in
                let text=value?.bestTranscription.formattedString
                let final=value?.isFinal == true
                let failed=error != nil
                DispatchQueue.main.async {
                    guard let self,!self.finished else{return}
                    if let text,!text.isEmpty {self.show(text)}
                    if final || failed {self.end(self.transcript.text.isEmpty ? "没有识别到内容。请检查本机普通话资源或使用系统键盘听写。" : "听写已结束，填入后可继续编辑。")}
                }
            }
            captureAudio(input,format,req)
            tapped=true;engine.prepare();try engine.start()
            note.text="● 正在听写普通话 · 最长 55 秒 · 不会自动发送"
            stop.isEnabled=true
            timer=Task { [weak self] in
                try? await Task.sleep(nanoseconds:55_000_000_000)
                if !Task.isCancelled {self?.stopRecording()}
            }
        } catch {end("麦克风启动失败，请关闭其他录音应用后重试。")}
    }
    private func show(_ text:String){
        transcript.text=text
        if !text.isEmpty {transcript.scrollRangeToVisible(NSRange(location:(text as NSString).length-1,length:1))}
    }
    private func releaseMic(){
        if engine.isRunning {engine.stop()}
        if tapped {engine.inputNode.removeTap(onBus:0);tapped=false}
        if active {try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation);active=false}
    }
    @objc private func interrupted(){
        guard !finished else{return}
        end("听写已暂停，已识别的内容可以填入草稿。")
    }
    private func stopRecording(){
        guard !finished,!finalizing else{return}
        finalizing=true;stop.isEnabled=false
        note.text="正在整理文字…"
        releaseMic();request?.endAudio();timer?.cancel()
        timer=Task { [weak self] in
            try? await Task.sleep(nanoseconds:2_500_000_000)
            guard !Task.isCancelled,let self else{return}
            self.end(self.transcript.text.isEmpty ? "未识别到内容，请取消后重试。" : "已停止录音，填入后可继续编辑。")
        }
    }
    private func end(_ message:String){
        finished=true;timer?.cancel();releaseMic()
        recognition?.cancel();recognition=nil;request=nil;recognizer=nil
        stop.isEnabled=false
        note.text=message
        use.isEnabled = !transcript.text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
    }
    private func deliver(_ text:String){
        let done=result;result=nil;done?(["text":text])
    }
    func finish(_ text:String){
        end("")
        let done=result;result=nil
        dismiss(animated:true){done?(["text":text])}
    }
}
