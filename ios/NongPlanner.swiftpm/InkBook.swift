import UIKit
import PencilKit
import Vision
import UniformTypeIdentifiers

// Ink never enters planner.json, WebDAV, the LAN database or model context.
struct InkPage: Codable {
    var id: UUID
    var key: String
    var title: String
    var paper: Int
    var modified: Date
    var revision: UUID
    var archived: Bool
    var pageCount: Int
    var summary: Object {
        ["id":id.uuidString,"key":key,"title":title,"paper":paper,"at":modified.timeIntervalSince1970*1000,
         "archived":archived,"count":pageCount]
    }
}
struct InkRecord: Codable {
    var page: InkPage
    var drawing: Data
}
struct InkArchive: Codable {
    let version: Int
    let records: [InkRecord]
}

@MainActor
enum InkBook {
    static let size = CGSize(width:760,height:1000)
    static func root() throws -> URL {
        let fm=FileManager.default
        let folder=try fm.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
            .appendingPathComponent("InkBook",isDirectory:true)
        try fm.createDirectory(at:folder,withIntermediateDirectories:true)
        return folder
    }
    static func url(_ id:UUID) throws -> URL { try root().appendingPathComponent(id.uuidString+".ink") }
    static func read(_ id:UUID) throws -> InkRecord {
        let value=try PropertyListDecoder().decode(InkRecord.self,from:Data(contentsOf:url(id)))
        guard value.page.id == id else { throw PlannerError("手写页编号不符") }
        return value
    }
    // Only lightweight descriptors are read when browsing. One atomic file per editable page.
    static func pages() throws -> [InkPage] {
        struct Header: Decodable { let page:InkPage }
        let paths=try FileManager.default.contentsOfDirectory(at:root(),includingPropertiesForKeys:nil)
        return try paths.filter{$0.pathExtension=="ink"}.map { path in
            let header=try PropertyListDecoder().decode(Header.self,from:Data(contentsOf:path,options:.mappedIfSafe))
            return header.page
        }.sorted{$0.modified > $1.modified}
    }
    static func write(_ value:InkRecord) throws {
        let path=try url(value.page.id)
        let encoder=PropertyListEncoder()
        encoder.outputFormat = .binary
        try encoder.encode(value).write(to:path,options:[.atomic,.completeFileProtection])
    }
    static func open(_ args:Object) throws -> InkRecord {
        if let id=UUID(uuidString:args.str("id")) { return try read(id) }
        let key=args.str("key")
        guard !key.isEmpty,key.count<=300 else {throw PlannerError("请先选择手写页")}
        if key != "free" && !args.flag("new"),let p=try pages().first(where:{$0.key==key && !$0.archived}) {
            return try read(p.id)
        }
        let paper=key.hasPrefix("week:") ? 2 : (key.hasPrefix("day:") ? 1 : 0)
        let page=InkPage(id:UUID(),key:key,title:String(args.str("title").prefix(100)),paper:paper,
                         modified:Date(),revision:UUID(),archived:false,pageCount:1)
        return InkRecord(page:page,drawing:PKDrawing().dataRepresentation())
    }
    static func archive() throws -> Data {
        let rows=try pages().map{try read($0.id)}
        guard !rows.isEmpty else {throw PlannerError("还没有手写页")}
        return try JSONEncoder().encode(InkArchive(version:1,records:rows))
    }
    static func restore(_ data:Data) throws -> Int {
        let archive=try JSONDecoder().decode(InkArchive.self,from:data)
        guard archive.version==1 else { throw PlannerError("无法识别此手写备份版本") }
        var existing=Set(try pages().map{$0.revision})
        var copies=[InkRecord]()
        for var item in archive.records where !existing.contains(item.page.revision) {
            guard (0...3).contains(item.page.paper),(1...30).contains(item.page.pageCount),
                  item.page.title.count<=100,item.page.key.count<=300 else {throw PlannerError("手写页格式有误")}
            _ = try PKDrawing(data:item.drawing)
            existing.insert(item.page.revision)
            item.page.id=UUID()
            copies.append(item)
        }
        for item in copies {try write(item)}
        return copies.count
    }
    static func handle(_ data:Object) throws -> Object {
        switch data.str("op") {
        case "list": return ["pages":try pages().map{$0.summary}]
        case "archive":
            guard let id=UUID(uuidString:data.str("id")) else { throw PlannerError("找不到手写页") }
            var item=try read(id)
            item.page.archived=data.flag("archived")
            item.page.revision=UUID()
            try write(item)
        default: throw PlannerError("无效的手写操作")
        }
        return ["ok":true]
    }
}

@MainActor
final class InkPaper:UIView {
    var kind=0
    var number=1
    var title=""
    var scale:CGFloat=1
    var offset=CGPoint.zero
    var accent=UIColor(red:0.53,green:0.28,blue:0.21,alpha:1)
    static let sheet=UIColor(red:1,green:0.994,blue:0.967,alpha:1)
    override func draw(_ rect:CGRect){
        guard let ctx=UIGraphicsGetCurrentContext() else{return}
        ctx.translateBy(x:-offset.x,y:-offset.y)
        ctx.scaleBy(x:scale,y:scale)
        for i in 0..<number {
            let y=CGFloat(i)*1000
            if (y+1000)*scale<offset.y || y*scale>offset.y+bounds.height {continue}
            ctx.saveGState();ctx.translateBy(x:0,y:y);paint(ctx,i);ctx.restoreGState()
        }
    }
    func paint(_ ctx:CGContext,_ index:Int) {
        ctx.setFillColor(Self.sheet.cgColor)
        ctx.fill(CGRect(origin:.zero,size:InkBook.size))
        let light=accent.withAlphaComponent(0.19).cgColor
        func line(_ x:CGFloat,_ y:CGFloat,_ xx:CGFloat,_ yy:CGFloat) {
            ctx.setStrokeColor(light);ctx.setLineWidth(0.8)
            ctx.move(to:CGPoint(x:x,y:y));ctx.addLine(to:CGPoint(x:xx,y:yy));ctx.strokePath()
        }
        func label(_ text:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat,_ width:CGFloat=610) {
            (text as NSString).draw(in:CGRect(x:x,y:y,width:width,height:size*1.45),withAttributes:[
                .font:UIFont.systemFont(ofSize:size,weight:.medium),.foregroundColor:accent])
        }
        label("N O N G    /    "+["N O T E S","D A I L Y","W E E K L Y","B L A N K"][kind],38,25,11)
        label(title,38,46,22);label(String(format:"%02d",index+1),685,46,18,53)
        line(38,89,722,89)
        if kind==0 {
            ctx.setFillColor(accent.withAlphaComponent(0.28).cgColor)
            for y in stride(from:119,through:950,by:24) {
                for x in stride(from:44,through:720,by:24) {ctx.fillEllipse(in:CGRect(x:CGFloat(x),y:CGFloat(y),width:2,height:2))}
            }
        } else if kind==1 {
            label("今日三件事",40,109,15)
            for i in 0..<3 {
                let y=CGFloat(i*48+155)
                ctx.setStrokeColor(accent.withAlphaComponent(0.5).cgColor)
                ctx.strokeEllipse(in:CGRect(x:44,y:y,width:15,height:15));line(77,y+19,720,y+19)
            }
            label("时间安排",40,305,15);label("随手记",425,305,15)
            line(395,306,395,940)
            for i in 0..<16 {
                let y=CGFloat(349+i*38)
                label(String(format:"%02d:00",i+7),40,y,12);line(94,y+18,366,y+18);line(426,y+18,722,y+18)
            }
        } else if kind==2 {
            let names=["周一","周二","周三","周四","周五","周六","周日","本周重点"]
            line(380,110,380,950)
            for i in 0..<8 {
                let x:CGFloat=i%2==0 ? 40 : 405
                let y=CGFloat(116+i/2*214)
                label(names[i],x,y,15)
                for j in 1...4 { line(x,y+CGFloat(44*j),x+313,y+CGFloat(44*j)) }
            }
        }
        line(38,961,722,961)
        label("NONG PLANNER",38,973,10)
    }
}

@MainActor
final class InkEditor:UIViewController,PKCanvasViewDelegate {
    var record:InkRecord
    let canvas=PKCanvasView()
    private let paper=InkPaper()
    private let titleBox=UITextField()
    private let state=UILabel()
    private let tools=UIStackView()
    private let swatches=UIStackView()
    private let back=UIButton(type:.system),forward=UIButton(type:.system)
    private let mode=UIButton(type:.system),palette=UIButton(type:.system)
    private let thickness=UIButton(type:.system),tip=UIButton(type:.system)
    private let convert=UIButton(type:.system)
    private var brush=0,color=0,widthIndex=1
    private var previousPen=0
    private let undoTap=UITapGestureRecognizer()
    private var toolInUse=false
    private var eraseStarted=false
    private let input=PenInput(target:nil,action:nil)
    private let live=CAShapeLayer()
    private var submitted=[CAShapeLayer]()

    private func installPen(){
        input.cancelsTouchesInView=false
        input.delaysTouchesEnded=false
        input.preview={ [weak self] shape,color in
            guard let self else{return}
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            self.live.fillColor=color.cgColor
            self.live.path=shape
            CATransaction.commit()
        }
        input.commit={ [weak self] stroke in self?.commitPen(stroke) }
        canvas.addGestureRecognizer(input)
        view.layer.addSublayer(live)
    }
    private func positionInk(_ layer:CAShapeLayer){
        let zoom=canvas.zoomScale
        layer.position=CGPoint(x:canvas.frame.minX-canvas.contentOffset.x,
                               y:canvas.frame.minY-canvas.contentOffset.y)
        layer.setAffineTransform(CGAffineTransform(scaleX:zoom,y:zoom))
        layer.zPosition=1
    }
    private func commitPen(_ stroke:PKStroke){
        // Keep the exact filled outline on screen during the tile handoff.
        // This layer never writes to the drawing or participates in undo.
        if live.path != nil {
            let layer=CAShapeLayer()
            layer.fillColor=stroke.ink.color.cgColor
            layer.path=stroke.mask?.cgPath
            positionInk(layer)
            view.layer.insertSublayer(layer,below:live)
            submitted.append(layer)
            DispatchQueue.main.asyncAfter(deadline:.now()+0.18){[weak self,weak layer] in
                guard let self,let layer else{return}
                layer.removeFromSuperlayer()
                self.submitted.removeAll{$0 === layer}
            }
        }
        insertStroke(stroke)
    }
    private func clearSubmitted(){
        for layer in submitted {layer.removeFromSuperlayer()}
        submitted.removeAll()
    }
    func canvasViewDidFinishRendering(_ canvasView:PKCanvasView){clearSubmitted()}
    private func insertStroke(_ stroke:PKStroke){
        let index=canvas.drawing.strokes.count
        canvas.undoManager?.registerUndo(withTarget:self){editor in editor.removeStroke(at:index)}
        canvas.drawing.strokes.append(stroke)
        changed()
    }
    private func removeStroke(at index:Int){
        clearSubmitted()
        var drawing=canvas.drawing
        guard drawing.strokes.indices.contains(index) else{return}
        let stroke=drawing.strokes.remove(at:index)
        canvas.undoManager?.registerUndo(withTarget:self){editor in editor.insertStroke(stroke)}
        canvas.drawing=drawing
        changed()
    }
    private func selectBrush(_ index:Int){
        if index != 3 && index != 4 {previousPen=index}
        brush=index
        updateTools()
    }
    func canvasViewDidBeginUsingTool(_ canvasView:PKCanvasView){
        toolInUse=true
        eraseStarted=brush==3
    }
    func canvasViewDidEndUsingTool(_ canvasView:PKCanvasView){
        toolInUse=false
        defer {eraseStarted=false}
        if eraseStarted && brush==3 {selectBrush(previousPen)}
    }
    @objc private func undoStroke(){
        guard !input.writing,!toolInUse, !canvas.isZooming, !canvas.isDragging,
              let history=canvas.undoManager,history.canUndo else{return}
        clearSubmitted()
        history.undo()
        UISelectionFeedbackGenerator().selectionChanged()
    }
    private var paletteButtons=[UIButton]()
    private var pending:DispatchWorkItem?
    private var dirty=false
    private var previousWidth:CGFloat=0
    private var original:UUID?
    private let close:(Object)->Void
    private let colors:[UIColor]=[0x332F32,0xAD5043,0x356596,0x397565,0x99619D,0xD99524].map { (n:Int) -> UIColor in
        let r=CGFloat(n >> 16)/255
        let g=CGFloat((n >> 8) & 255)/255
        let b=CGFloat(n & 255)/255
        return UIColor(red:r,green:g,blue:b,alpha:1)
    }
    init(_ value:InkRecord,theme:String,completion:@escaping(Object)->Void) throws {
        record=value;close=completion
        let drawing=try PKDrawing(data:value.drawing)
        super.init(nibName:nil,bundle:nil)
        if FileManager.default.fileExists(atPath:try InkBook.url(value.page.id).path){original=value.page.revision}
        canvas.maximumSupportedContentVersion = .latest
        canvas.drawing=drawing
        paper.accent=colors[["blue":2,"green":3,"pink":4,"yellow":5][theme] ?? 1]
        modalPresentationStyle = .fullScreen
        isModalInPresentation=true
    }
    required init?(coder:NSCoder){fatalError()}
    private func button(_ name:String,_ image:String?=nil,_ fn:@escaping()->Void)->UIButton {
        let b=UIButton(type:.system)
        setup(b,name,image,fn)
        return b
    }
    private func setup(_ b:UIButton,_ name:String,_ image:String?=nil,_ fn:@escaping()->Void) {
        b.accessibilityLabel=name
        if let img=image {b.setImage(UIImage(systemName:img),for:.normal)}
        else {b.setTitle(name,for:.normal)}
        b.tintColor=paper.accent
        b.titleLabel?.font = .systemFont(ofSize:15,weight:.medium)
        b.widthAnchor.constraint(greaterThanOrEqualToConstant:image==nil ? 55 : 41).isActive=true
        b.addAction(UIAction{_ in fn()},for:.touchUpInside)
    }
    private func toolMenu(_ b:UIButton,_ names:[String],_ selected:Int,_ fn:@escaping(Int)->Void) {
        b.showsMenuAsPrimaryAction=true
        b.menu=UIMenu(children:names.enumerated().map{ i,name in
            UIAction(title:name,state:selected==i ? .on : .off){_ in fn(i)}
        })
    }
    private func updateTools(){
        let pens=["钢笔","铅笔","荧光笔","橡皮","套索"]
        tip.setTitle(pens[brush]+" ⌄",for:.normal)
        toolMenu(tip,pens,brush){[weak self] i in self?.selectBrush(i)}
        let widths=["细","中","粗"]
        thickness.setTitle(widths[widthIndex]+" ⌄",for:.normal)
        toolMenu(thickness,widths,widthIndex){[weak self] i in self?.widthIndex=i;self?.updateTools()}
        let papers=["点阵","日计划","周计划","空白"]
        palette.setTitle(papers[record.page.paper]+" ⌄",for:.normal)
        toolMenu(palette,papers,record.page.paper){[weak self] i in
            self?.record.page.paper=i; self?.paper.kind=i; self?.paper.setNeedsDisplay(); self?.changed();self?.updateTools()
        }
        for (i,b) in paletteButtons.enumerated() { b.setImage(UIImage(systemName:i==color && brush != 3 && brush != 4 ? "checkmark.circle.fill":"circle.fill"),for:.normal) }
        if brush==3 { canvas.tool=PKEraserTool(.vector) }
        else if brush==4 { canvas.tool=PKLassoTool() }
        else {
            let type:PKInkingTool.InkType = brush==1 ? .pencil : (brush==2 ? .marker : .pen)
            let widths:[CGFloat] = brush==2 ? [10,18,28] : (brush==0 ? PenSettings.baseWidths : [1.5,3,6])
            let range=type.validWidthRange
            let width=min(range.upperBound,max(range.lowerBound,widths[widthIndex]))
            canvas.tool=PKInkingTool(type,color:colors[color],width:width)
        }
        input.width=PenSettings.baseWidths[widthIndex]
        input.color=colors[color]
        let fingers=canvas.drawingPolicy == .anyInput
        let pencil=NSNumber(value:UITouch.TouchType.pencil.rawValue)
        let finger=NSNumber(value:UITouch.TouchType.direct.rawValue)
        input.allowedTouchTypes=fingers ? [pencil,finger] : [pencil]
        input.isEnabled=brush==0
        if #available(iOS 18.0,*) {canvas.isDrawingEnabled=brush != 0}
        canvas.drawingGestureRecognizer.isEnabled=brush != 0
        canvas.panGestureRecognizer.minimumNumberOfTouches=fingers ? 2 : 1
        canvas.panGestureRecognizer.allowedTouchTypes=[finger]
        mode.setTitle(canvas.drawingPolicy == .pencilOnly ? "仅用笔":"可手写",for:.normal)
        mode.accessibilityValue=mode.title(for:.normal)
        back.isEnabled=canvas.undoManager?.canUndo ?? false
        forward.isEnabled=canvas.undoManager?.canRedo ?? false
    }
    override func viewDidLoad(){
        super.viewDidLoad()
        overrideUserInterfaceStyle = .light
        view.backgroundColor=InkPaper.sheet
        let top=UIStackView()
        top.alignment = .center;top.spacing=10
        top.addArrangedSubview(button("完成"){[weak self] in self?.finish([:])})
        titleBox.text=record.page.title;titleBox.textColor = .label
        titleBox.font = .systemFont(ofSize:17,weight:.semibold)
        titleBox.returnKeyType = .done
        titleBox.addAction(UIAction{[weak self] _ in
            guard let self else{return}
            let name=String((self.titleBox.text ?? "").prefix(100))
            self.record.page.title=name.isEmpty ? "未命名手记":name
            self.paper.title=self.record.page.title;self.paper.setNeedsDisplay();self.changed()
        },for:.editingChanged)
        titleBox.addAction(UIAction{[weak self] _ in self?.titleBox.resignFirstResponder()},for:.editingDidEndOnExit)
        titleBox.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
        top.addArrangedSubview(titleBox)
        state.text="仅存本机";state.textColor = .secondaryLabel;state.font = .systemFont(ofSize:12)
        state.setContentCompressionResistancePriority(.required,for:.horizontal)
        top.addArrangedSubview(state)
        setup(convert,"转文字"){[weak self] in self?.recognize()}
        convert.setContentCompressionResistancePriority(.required,for:.horizontal)
        top.addArrangedSubview(convert)
        top.addArrangedSubview(button("导出 PDF","square.and.arrow.up"){[weak self] in self?.share()})
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["NONG_SMOKE"]=="draw" {
            mode.accessibilityIdentifier="pen-mode"
            titleBox.accessibilityIdentifier="pen-check"
            titleBox.accessibilityLabel="ink-0"
        }
        #endif
        setup(back,"撤销","arrow.uturn.backward"){[weak self] in self?.undoStroke()}
        setup(forward,"重做","arrow.uturn.forward"){[weak self] in guard let self,!self.input.writing else{return};self.canvas.undoManager?.redo()}
        setup(tip,"选笔"){};setup(thickness,"粗细"){};setup(palette,"纸张"){}
        setup(mode,"切换手指书写"){[weak self] in
            guard let self else{return}
            self.canvas.drawingPolicy=self.canvas.drawingPolicy == .pencilOnly ? .anyInput : .pencilOnly
            self.updateTools()
        }
        let strip=UIScrollView()
        strip.showsHorizontalScrollIndicator=false
        tools.spacing=8;tools.alignment = .center
        swatches.spacing=0
        for (i,c) in colors.enumerated() {
            let b=button(["墨黑","朱红","蓝","松绿","紫","金黄"][i],"circle.fill"){[weak self] in
                guard let self else{return}
                self.color=i;self.selectBrush(self.previousPen)
            }
            b.tintColor=c;swatches.addArrangedSubview(b);paletteButtons.append(b)
        }
        let erase=button("橡皮","eraser"){[weak self] in self?.selectBrush(3)}
        let add=button("加一页","plus.rectangle.on.rectangle"){[weak self] in self?.appendPage()}
        for v in [back,forward,tip,erase,thickness,swatches,palette,mode,add] as [UIView]{tools.addArrangedSubview(v)}
        strip.addSubview(tools)
        paper.title=record.page.title;paper.kind=record.page.paper;paper.number=record.page.pageCount
        paper.isOpaque=true;paper.backgroundColor=UIColor(white:0.925,alpha:1)
        canvas.isOpaque=false;canvas.backgroundColor = .clear;canvas.drawingPolicy = .pencilOnly
        canvas.delegate=self;canvas.contentInsetAdjustmentBehavior = .never
        undoTap.numberOfTouchesRequired=2
        undoTap.numberOfTapsRequired=1
        undoTap.allowedTouchTypes=[NSNumber(value:UITouch.TouchType.direct.rawValue)]
        undoTap.addTarget(self,action:#selector(undoStroke))
        // Keep taps independent of Pencil strokes. A pan or pinch wins over a tap.
        if let pinch=canvas.pinchGestureRecognizer {undoTap.require(toFail:pinch)}
        canvas.addGestureRecognizer(undoTap)
        canvas.maximumZoomScale=4
        canvas.alwaysBounceVertical=true
        let hint=UILabel();hint.textAlignment = .center;hint.font = .systemFont(ofSize:11)
        hint.text="双指轻点撤销  ·  捏合缩放  ·  擦完自动回笔  ·  横滑工具栏"
        hint.textColor = .secondaryLabel
        let area=view.safeAreaLayoutGuide
        for v in [top,strip,paper,canvas,hint] as [UIView]{view.addSubview(v);v.translatesAutoresizingMaskIntoConstraints=false}
        tools.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo:area.topAnchor),top.heightAnchor.constraint(equalToConstant:52),
            top.leadingAnchor.constraint(equalTo:area.leadingAnchor,constant:12),top.trailingAnchor.constraint(equalTo:area.trailingAnchor,constant:-10),
            strip.topAnchor.constraint(equalTo:top.bottomAnchor),strip.leadingAnchor.constraint(equalTo:area.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo:area.trailingAnchor),strip.heightAnchor.constraint(equalToConstant:49),
            tools.leadingAnchor.constraint(equalTo:strip.contentLayoutGuide.leadingAnchor,constant:12),
            tools.topAnchor.constraint(equalTo:strip.contentLayoutGuide.topAnchor),
            tools.bottomAnchor.constraint(equalTo:strip.contentLayoutGuide.bottomAnchor),
            tools.trailingAnchor.constraint(equalTo:strip.contentLayoutGuide.trailingAnchor,constant:-12),
            tools.heightAnchor.constraint(equalTo:strip.frameLayoutGuide.heightAnchor),
            hint.bottomAnchor.constraint(equalTo:area.bottomAnchor),hint.leadingAnchor.constraint(equalTo:area.leadingAnchor),
            hint.trailingAnchor.constraint(equalTo:area.trailingAnchor),hint.heightAnchor.constraint(equalToConstant:25),
            canvas.topAnchor.constraint(equalTo:strip.bottomAnchor),canvas.leadingAnchor.constraint(equalTo:area.leadingAnchor),
            canvas.trailingAnchor.constraint(equalTo:area.trailingAnchor),canvas.bottomAnchor.constraint(equalTo:hint.topAnchor),
            paper.topAnchor.constraint(equalTo:canvas.topAnchor),paper.leadingAnchor.constraint(equalTo:canvas.leadingAnchor),
            paper.trailingAnchor.constraint(equalTo:canvas.trailingAnchor),paper.bottomAnchor.constraint(equalTo:canvas.bottomAnchor)
        ])
        installPen()
        updateTools()
        NotificationCenter.default.addObserver(self,selector:#selector(flush),name:UIApplication.willResignActiveNotification,object:nil)
    }


    override func viewDidLayoutSubviews(){
        super.viewDidLayoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        positionInk(live)
        CATransaction.commit()
        let w=canvas.bounds.width
        if w>0 && w != previousWidth {
            let fit=min(3.8,w/760)
            let ratio=previousWidth>0 ? canvas.zoomScale/canvas.minimumZoomScale : 1
            previousWidth=w
            canvas.minimumZoomScale=fit
            canvas.zoomScale=min(4,fit*ratio)
            syncSize()
        }
    }
    private func syncSize(){
        paper.number=record.page.pageCount
        canvas.contentSize=CGSize(width:760*canvas.zoomScale,height:CGFloat(record.page.pageCount)*1000*canvas.zoomScale)
        alignPaper()
    }
    private func alignPaper(){
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        positionInk(live)
        for layer in submitted {positionInk(layer)}
        CATransaction.commit()
        paper.offset=canvas.contentOffset;paper.scale=canvas.zoomScale;paper.setNeedsDisplay()
    }
    func scrollViewDidScroll(_ scrollView:UIScrollView){alignPaper()}
    func scrollViewDidZoom(_ scrollView:UIScrollView){alignPaper()}
    func canvasViewDrawingDidChange(_ canvasView:PKCanvasView){
        changed()
    }
    private func appendPage(){
        guard record.page.pageCount<30 else {warn("每册最多 30 页，请新建手记。");return}
        record.page.pageCount+=1;syncSize()
        canvas.setContentOffset(CGPoint(x:0,y:min(canvas.contentSize.height-canvas.bounds.height,CGFloat(record.page.pageCount-1)*1000*canvas.zoomScale)),animated:true)
        changed()
    }
    private func changed(){
        #if targetEnvironment(simulator)
        if titleBox.accessibilityIdentifier=="pen-check" {
            titleBox.accessibilityLabel="ink-\(canvas.drawing.strokes.count)"
        }
        #endif
        dirty=true;state.text="保存中…"
        pending?.cancel()
        let job=DispatchWorkItem{[weak self] in self?.flush()}
        pending=job
        DispatchQueue.main.asyncAfter(deadline:.now()+0.55,execute:job)
        DispatchQueue.main.async{[weak self] in
            guard let self else {return}
            self.back.isEnabled=self.canvas.undoManager?.canUndo ?? false
            self.forward.isEnabled=self.canvas.undoManager?.canRedo ?? false
        }
    }
    @objc private func flush(){
        if UIApplication.shared.applicationState != .active {input.finish()}
        do {try save()}catch {state.text="保存失败"}
    }
    func save() throws {
        pending?.cancel()
        guard dirty else{return}
        var next=record
        if let previous=original,try InkBook.read(record.page.id).page.revision != previous {
            next.page.id=UUID()
            next.page.title=String(next.page.title.prefix(92))+" · 副本"
        }
        next.page.modified=Date();next.page.revision=UUID()
        next.drawing=canvas.drawing.dataRepresentation()
        try InkBook.write(next)
        if next.page.id != record.page.id {
            titleBox.text=next.page.title;paper.title=next.page.title;paper.setNeedsDisplay()
            warn("另一窗口已更改原稿，本次笔迹已另存为副本。")
        }
        original=next.page.revision;record=next;dirty=false;state.text="已存本机"
    }
    private func warn(_ text:String){
        guard presentedViewController==nil else{return}
        let a=UIAlertController(title:"手写本",message:text,preferredStyle:.alert)
        a.addAction(UIAlertAction(title:"知道了",style:.default));present(a,animated:true)
    }
    func finish(_ output:Object){
        input.finish()
        do {try save()}catch {warn("保存失败，请保持此页打开并导出 PDF。"+error.localizedDescription);return}
        guard presentedViewController==nil else{return}
        let done=close
        dismiss(animated:true){done(output)}
    }
    func pdf() -> Data {
        let bounds=CGRect(origin:.zero,size:InkBook.size)
        let drawing=canvas.drawing
        return UIGraphicsPDFRenderer(bounds:bounds).pdfData{ renderer in
            for index in 0..<record.page.pageCount {
                autoreleasepool {
                    renderer.beginPage()
                    paper.paint(renderer.cgContext,index)
                    let page=bounds.offsetBy(dx:0,dy:CGFloat(index)*1000)
                    drawing.image(from:page,scale:2).draw(in:bounds)
                }
            }
        }
    }
    private func share(){
        let target=FileManager.default.temporaryDirectory.appendingPathComponent("Nong-"+UUID().uuidString+".pdf")
        do {try pdf().write(to:target,options:[.atomic,.completeFileProtection])}
        catch {warn(error.localizedDescription);return}
        let sheet=UIActivityViewController(activityItems:[target],applicationActivities:nil)
        sheet.popoverPresentationController?.sourceView=view
        sheet.popoverPresentationController?.sourceRect=CGRect(x:view.bounds.maxX-40,y:50,width:2,height:2)
        sheet.completionWithItemsHandler={_,_,_,_ in try? FileManager.default.removeItem(at:target)}
        present(sheet,animated:true)
    }
    private func recognize(){
        let pos=(canvas.contentOffset.y+canvas.bounds.height/2)/canvas.zoomScale
        let index=max(0,min(record.page.pageCount-1,Int(pos/1000)))
        let rect=CGRect(origin:CGPoint(x:0,y:CGFloat(index)*1000),size:InkBook.size)
        let drawing=canvas.drawing
        // Recognize only the ink, never the printed template.
        let image=UIGraphicsImageRenderer(size:InkBook.size).image{ r in
            UIColor.white.setFill();r.fill(CGRect(origin:.zero,size:InkBook.size))
            drawing.image(from:rect,scale:2).draw(in:CGRect(origin:.zero,size:InkBook.size))
        }
        guard let cg=image.cgImage else{return}
        convert.isEnabled=false;convert.setTitle("识别中",for:.normal)
        DispatchQueue.global(qos:.userInitiated).async{[weak self] in
            let request=VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages=["zh-Hans","en-US"]
            request.usesLanguageCorrection=true
            let text:String
            do {
                try VNImageRequestHandler(cgImage:cg,options:[:]).perform([request])
                text=(request.results ?? []).compactMap{$0.topCandidates(1).first?.string}.joined(separator:"\n")
            } catch {text=""}
            DispatchQueue.main.async{[weak self] in
                guard let self,self.viewIfLoaded?.window != nil else{return}
                self.convert.isEnabled=true;self.convert.setTitle("转文字",for:.normal)
                self.finish(["convert":true,"text":text,"page":index+1,"title":self.record.page.title,"key":self.record.page.key])
            }
        }
    }
    #if targetEnvironment(simulator)
    func exerciseInk(_ first:Bool) throws {
        guard undoTap.numberOfTouchesRequired==2,canvas.gestureRecognizers?.contains(undoTap)==true,
              input.isEnabled,!canvas.drawingGestureRecognizer.isEnabled,
              tip.menu?.children.map({$0.title}) == ["钢笔","铅笔","荧光笔","橡皮","套索"] else {throw PlannerError("Wrong ink or gesture")}
        for pen in [0,1,2] {
            color=2;widthIndex=2;selectBrush(pen)
            guard let before=canvas.tool as? PKInkingTool else {throw PlannerError("No pen")}
            selectBrush(3)
            canvasViewDidBeginUsingTool(canvas)
            guard canvas.tool is PKEraserTool else {throw PlannerError("Eraser not active")}
            canvasViewDidEndUsingTool(canvas)
            guard let after=canvas.tool as? PKInkingTool, before.inkType==after.inkType,
                  before.color==after.color,before.width==after.width else {throw PlannerError("Eraser return mismatch")}
        }
        color=2;widthIndex=1;selectBrush(0)
        guard input.isEnabled,let manager=canvas.undoManager else {throw PlannerError("Pen capture unavailable")}
        try PenEngine.checkGeometry()
        let blue=colors[2]
        if first {
            // Feed a real lift beyond the previous sample, including equal timestamps.
            var pen=PenEngine(base:3.6)
            for n in 0..<91 {
                let location=CGPoint(x:110+CGFloat(n)*2,y:154+12*sin(CGFloat(n)/9))
                pen.add(PenSample(point:location,time:Double(n)/180,pressure:0.42))
            }
            pen.add(PenSample(point:CGPoint(x:300,y:140),time:0.50,pressure:nil))
            guard let stroke=pen.stroke(color:blue) else {throw PlannerError("Missing first stroke")}
            manager.beginUndoGrouping()
            commitPen(stroke)
            manager.endUndoGrouping()
            undoStroke()
            guard canvas.drawing.strokes.isEmpty else {throw PlannerError("Pen undo failed")}
            manager.redo()
            guard canvas.drawing.strokes.count==1 else {throw PlannerError("Pen redo failed")}
            for n in 1...3 {
                var dot=PenEngine(base:3.6)
                for i in 0..<n {
                    dot.add(PenSample(point:CGPoint(x:320+n*10,y:155),time:Double(i)*0.01,pressure:nil))
                }
                guard let stroke=dot.stroke(color:blue) else {throw PlannerError("Dot skipped")}
                commitPen(stroke)
            }
            var corner=PenEngine(base:3.6)
            for (i,p) in [CGPoint(x:380,y:142),CGPoint(x:380,y:148),CGPoint(x:380,y:160),
                          CGPoint(x:392,y:160),CGPoint(x:410,y:160),CGPoint(x:420,y:150)].enumerated(){
                corner.add(PenSample(point:p,time:0.01*Double(i),pressure:nil))
            }
            guard let lastStroke=corner.stroke(color:blue) else {throw PlannerError("Missing corner")}
            commitPen(lastStroke)
            try save()
            let backup=try InkBook.archive()
            guard try InkBook.restore(backup)==0,pdf().count>1000 else {throw PlannerError("Export or duplicate import failed")}
        }
        let saved=canvas.drawing.strokes
        guard saved.count==5,try InkBook.pages().count==1,
              let end=saved[0].path.last,hypot(end.location.x-300,end.location.y-140)<0.05,
              let mask=saved[0].mask,mask.contains(CGPoint(x:300,y:140)),
              saved[4].mask?.contains(CGPoint(x:420,y:150))==true else {
            throw PlannerError("Missing outline, ink or real endpoint after save")
        }
        // Inspect actual rasterized ink, not just the centerline metadata.
        for p in [CGPoint(x:300,y:140),CGPoint(x:330,y:155),CGPoint(x:340,y:155),
                  CGPoint(x:350,y:155),CGPoint(x:420,y:150)] {
            let rect=CGRect(x:p.x-1,y:p.y-1,width:2,height:2)
            let tile=canvas.drawing.image(from:rect,scale:8)
            var pixels=[UInt8](repeating:0,count:16*16*4)
            let visible=pixels.withUnsafeMutableBytes{raw -> Bool in
                guard let ctx=CGContext(data:raw.baseAddress,width:16,height:16,bitsPerComponent:8,bytesPerRow:64,
                                        space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue),
                      let cg=tile.cgImage else{return false}
                ctx.draw(cg,in:CGRect(x:0,y:0,width:16,height:16))
                return raw[(8*16+8)*4+3]>40
            }
            guard visible else{throw PlannerError("Raster lost endpoint \(p)")}
        }
    }
    #endif
}

