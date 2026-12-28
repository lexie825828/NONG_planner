import UIKit
import UIKit.UIGestureRecognizerSubclass
import PencilKit

// 钢笔手感只在这里调整。尺寸和速度按纸面 pt 计算，缩放不改变笔尖。
enum PenSettings {
    static let baseWidths:[CGFloat] = [1.5, 2.4, 3.6]
    static let positionSlow:CGFloat = 0.58
    static let positionFast:CGFloat = 0.90
    static let pressureAlpha:CGFloat = 0.32
    static let speedAlpha:CGFloat = 0.30
    static let widthAlpha:CGFloat = 0.40
    static let pressureWeight:CGFloat = 0.60
    static let speedFast:CGFloat = 850
    static let maxTailFraction:CGFloat = 0.25
    static let speedKnee:CGFloat = 480     // pt/s, half speed response
    static let pressureFull:CGFloat = 0.65 // fraction of maximumPossibleForce
    static let minWidth:CGFloat = 0.45
    static let maxWidth:CGFloat = 1.15
    static let tailTime:TimeInterval = 0.015
    static let tailLength:CGFloat = 7      // 末尾最多 7 pt，且不超过全长的 1/4
    static let tailWidth:CGFloat = 0.25
    static let dotSamples = 3
}

struct PenSample {
    let point:CGPoint
    let time:TimeInterval
    let pressure:CGFloat? // nil for a finger or a stylus without pressure
}
struct PenKnot {
    var point:CGPoint
    var width:CGFloat
    var time:TimeInterval
    func distance(to other:PenKnot)->CGFloat {
        hypot(point.x-other.point.x,point.y-other.point.y)
    }
}

struct PenEngine {
    typealias Tune = PenSettings
    let base:CGFloat
    private(set) var knots:[PenKnot]=[]
    private var last:PenSample?
    private var speed:CGFloat?
    private var force:CGFloat?
    init(base:CGFloat){self.base=base}

    // Coalesced Pencil events may arrive at 240 Hz. Tune the EMA at 120 Hz
    // and compensate for the sampling interval to keep a similar time constant.
    mutating func add(_ sample:PenSample){
        let interval=sample.time-(last?.time ?? (sample.time-1.0/120))
        let dt:TimeInterval=max(1.0/480,min(0.1,interval))
        func ema(_ previous:CGFloat,_ current:CGFloat,_ alpha:CGFloat)->CGFloat {
            let weight=1-CGFloat(pow(1-Double(alpha),dt*120))
            return previous+(current-previous)*weight
        }
        if let last {
            let dx=sample.point.x-last.point.x,dy=sample.point.y-last.point.y
            let v=min(4800,hypot(dx,dy)/CGFloat(dt))
            speed=ema(speed ?? v,v,Tune.speedAlpha)
        }
        if let p=sample.pressure {
            let value=min(1,max(0,p/Tune.pressureFull))
            force=ema(force ?? value,value,Tune.pressureAlpha)
        }
        let v=speed ?? Tune.speedKnee*0.5
        let slow=Tune.speedKnee/(v+Tune.speedKnee)
        var strength=slow
        if let force {strength+=Tune.pressureWeight*(force-slow)}
        let target=base*(Tune.minWidth+(Tune.maxWidth-Tune.minWidth)*strength)
        let alpha=Tune.positionSlow+(Tune.positionFast-Tune.positionSlow)*min(1,v/Tune.speedFast)
        var point=sample.point
        var width=target
        if let prev=knots.last {
            point.x=ema(prev.point.x,point.x,alpha)
            point.y=ema(prev.point.y,point.y,alpha)
            width=ema(prev.width,target,Tune.widthAlpha)
        }
        knots.append(PenKnot(point:point,width:width,time:sample.time))
        last=sample
    }

    // Never use a predicted touch. Preserve every filtered sample and extend
    // to the actual contact position, even when touch-up repeats a timestamp.
    func vertices(final:Bool)->[PenKnot] {
        guard let last,let filtered=knots.last else{return []}
        var end=filtered
        end.point=last.point
        if knots.count<=Tune.dotSamples {return [end]}
        var path=knots
        if end.point != filtered.point {path.append(end)}
        guard final else{return path}
        var length:CGFloat=0
        for i in 1..<path.count {length+=path[i].distance(to:path[i-1])}
        if length==0 {return [end]}
        let span=min(Tune.tailLength,length*Tune.maxTailFraction)
        guard span>0,Tune.tailTime>0 else{return path}
        // Both time and distance bound the easing. Interpolate the start of
        // the tail inside a sparse segment instead of thinning its whole length.
        var distance:CGFloat=0
        var result:[PenKnot]=[]
        let tip=base*Tune.tailWidth
        var b=end
        var t:CGFloat=0
        var cap=end
        cap.width=tip
        result.append(cap)
        for i in stride(from:path.count-2,through:0,by:-1){
            let a=path[i]
            let step=a.distance(to:b)
            let next=distance+step
            let byTime=CGFloat((end.time-a.time)/Tune.tailTime)
            let q=max(next/span,byTime)
            if q>=1 {
                let timeLeft=Tune.tailTime-(end.time-b.time)
                let timePart=b.time>a.time ? CGFloat(timeLeft/(b.time-a.time)) : 1
                let spacePart=step>0 ? (span-distance)/step : 1
                let f=max(0,min(1,min(timePart,spacePart)))
                if f>0 && t<0.65 {
                    var mid=Self.between(b,a,f*0.5)
                    let r=(t+1)*0.5
                    mid.width=tip+(mid.width-tip)*r*r
                    result.append(mid)
                }
                if f<1 {result.append(Self.between(b,a,f))}
                result.append(contentsOf:path[...i].reversed())
                break
            }
            if q-t>0.35 {
                var mid=Self.between(b,a,0.5)
                let r=(q+t)*0.5
                mid.width=tip+(mid.width-tip)*r*r
                result.append(mid)
            }
            var knot=a
            knot.width=tip+(a.width-tip)*q*q
            result.append(knot)
            b=a;distance=next;t=q
        }
        return Array(result.reversed())
    }
    private static func between(_ a:PenKnot,_ b:PenKnot,_ f:CGFloat)->PenKnot {
        let xy=CGPoint(x:a.point.x+(b.point.x-a.point.x)*f,y:a.point.y+(b.point.y-a.point.y)*f)
        return PenKnot(point:xy,width:a.width+(b.width-a.width)*f,time:a.time+(b.time-a.time)*Double(f))
    }

    // Two normal-offset rails, with a circular arc on each outside turn.
    // Inside turns overlap using nonzero winding, including tight reversals.
    static func outline(_ points:[PenKnot])->CGPath {
        let path=CGMutablePath()
        var nodes=[PenKnot]()
        for p in points {
            if let old=nodes.last,old.point==p.point {
                // A stationary lift may repeat an exact coordinate. Preserve
                // the union of both circular footprints at the shared center.
                nodes[nodes.count-1].width=max(old.width,p.width)
            }
            else {nodes.append(p)}
        }
        guard let first=nodes.first else{return path}
        if nodes.count==1 {
            let r=first.width/2
            path.addEllipse(in:CGRect(x:first.point.x-r,y:first.point.y-r,width:2*r,height:2*r))
            return path
        }
        func rail(_ start:Int,_ step:Int){
            var previous:CGFloat=0
            for k in 0..<nodes.count-1 {
                let i=start+k*step
                let a=nodes[i],b=nodes[i+step]
                let dx=b.point.x-a.point.x,dy=b.point.y-a.point.y
                let d=hypot(dx,dy)
                let nx = -dy/d,ny=dx/d
                let angle=atan2(ny,nx)
                let left=CGPoint(x:a.point.x+nx*a.width/2,y:a.point.y+ny*a.width/2)
                if k==0 {
                    if step>0 {path.move(to:left)}
                } else if abs(angle-previous)<0.00001 {
                    path.addLine(to:left)
                } else if sin(angle-previous)<0 || cos(angle-previous) < -0.9999 {
                    path.addArc(center:a.point,radius:a.width/2,startAngle:previous,endAngle:angle,clockwise:true)
                } else {
                    path.addLine(to:a.point)
                    path.addLine(to:left)
                }
                path.addLine(to:CGPoint(x:b.point.x+nx*b.width/2,y:b.point.y+ny*b.width/2))
                previous=angle
            }
            let tip=nodes[start+(nodes.count-1)*step]
            path.addArc(center:tip.point,radius:tip.width/2,startAngle:previous,endAngle:previous - .pi,clockwise:true)
        }
        rail(0,1);rail(nodes.count-1,-1)
        path.closeSubpath()
        return path
    }

    // PencilKit stores one editable vector stroke. A fixed, opaque carrier
    // covers the outline. Only the filled mask determines the visible nib.
    func stroke(color:UIColor)->PKStroke? {
        let vertices=vertices(final:true)
        guard let first=vertices.first else{return nil}
        let contour=Self.outline(vertices)
        let shape=contour.normalized(using:.winding)
        let mask=UIBezierPath(cgPath:shape.isEmpty ? contour : shape)
        let diameter=max(4,base*2.0)
        let size=CGSize(width:diameter,height:diameter)
        var samples=[PKStrokePoint]()
        for (i,knot) in vertices.enumerated(){
            // Clamp B-spline corners to the polyline so the carrier covers
            // sharp turns as well as the exact endpoint, without tilt input.
            let p=PKStrokePoint(location:knot.point,timeOffset:max(0,knot.time-first.time),
                                size:size,opacity:1,force:1,azimuth:0,altitude:.pi/2)
            samples.append(p)
            if i>0 && i+1<vertices.count {
                let a=vertices[i-1].point,b=knot.point,c=vertices[i+1].point
                let chord=CGVector(dx:c.x-a.x,dy:c.y-a.y)
                let deviation=hypot(b.x-(a.x+c.x)/2,b.y-(a.y+c.y)/2)
                if deviation>diameter*0.35 || (chord.dx==0 && chord.dy==0) {
                    samples.append(p);samples.append(p)
                }
            }
        }
        let path=PKStrokePath(controlPoints:samples,creationDate:Date())
        return PKStroke(ink:PKInk(.pen,color:color),path:path,transform:.identity,mask:mask)
    }
}

// Observe the real Pencil events directly, before any PencilKit stroke fitting.
// Finger drawing stays tentative until movement so a two-finger tap can undo.
@MainActor
final class PenInput: UIGestureRecognizer {
    var width:CGFloat=PenSettings.baseWidths[1]
    var color:UIColor = .black
    var preview:((CGPath?,UIColor)->Void)?
    var commit:((PKStroke)->Void)?
    private var contact:UITouch?
    private var pen:PenEngine?
    private var origin=CGPoint.zero
    private var ink:UIColor = .black
    private var pressureReference:CGFloat?
    private var hasPressure=false // once detected, even a steady pen can vary widths by pressure
    var writing:Bool {pen != nil}

    private func read(_ touch:UITouch,_ event:UIEvent,ended:Bool){
        guard let canvas=view as? PKCanvasView else{return}
        let scale=max(0.01,canvas.zoomScale)
        let events=event.coalescedTouches(for:touch) ?? []
        func append(_ item:UITouch,up:Bool){
            let p=item.preciseLocation(in:canvas)
            let location=CGPoint(x:p.x/scale,y:p.y/scale)
            var value:CGFloat?
            if item.type == .pencil && item.maximumPossibleForce>0 && item.force>0 && !up {
                let normalized=item.force/item.maximumPossibleForce
                // Some non-pressure styluses report a constant placeholder.
                if let reference=pressureReference {
                    if abs(normalized-reference)>0.0001 {hasPressure=true}
                } else {pressureReference=normalized}
                if hasPressure {value=normalized}
            }
            pen?.add(PenSample(point:location,time:item.timestamp,pressure:value))
        }
        // UIKit's final coalesced event is a copy of the main touch. Use the
        // main touch itself in that slot, including when there is no batch.
        for item in events.dropLast(){append(item,up:false)}
        append(touch,up:ended)
        if !ended,let pen {preview?(PenEngine.outline(pen.vertices(final:false)),ink)}
    }
    override func touchesBegan(_ touches:Set<UITouch>,with event:UIEvent){
        guard let t=touches.first else{return}
        if let active=contact,active.type == .pencil {
            for extra in touches {ignore(extra,for:event)}
            return
        }
        guard contact==nil,touches.count==1 else {
            abort();return
        }
        contact=t;origin=t.preciseLocation(in:view)
        pen=PenEngine(base:width);ink=color
        if t.type == .pencil {state = .began}
        read(t,event,ended:false)
    }
    override func touchesMoved(_ touches:Set<UITouch>,with event:UIEvent){
        guard let t=contact,touches.contains(t) else{return}
        if state == .possible {
            let p=t.preciseLocation(in:view)
            if hypot(p.x-origin.x,p.y-origin.y)>2 {state = .began}
        } else {state = .changed}
        read(t,event,ended:false)
    }
    override func touchesEnded(_ touches:Set<UITouch>,with event:UIEvent){
        guard let t=contact,touches.contains(t) else{return}
        read(t,event,ended:true)
        finish()
        state = .ended
    }
    func finish(){
        guard let engine=pen else{return}
        pen=nil;contact=nil
        if let stroke=engine.stroke(color:ink){commit?(stroke)}
        preview?(nil,ink)
    }
    private func abort(){
        pen=nil;contact=nil
        preview?(nil,ink)
        state = state == .possible ? .failed : .cancelled
    }
    override func touchesCancelled(_ touches:Set<UITouch>,with event:UIEvent){
        if contact?.type == .pencil {finish()}
        abort()
    }
    override func reset(){
        if pen != nil {preview?(nil,ink)}
        pen=nil;contact=nil;pressureReference=nil
        super.reset()
    }
}

#if targetEnvironment(simulator)
extension PenEngine {
    static func checkGeometry() throws {
        func line(_ step:CGPoint,_ pressure:CGFloat?,_ count:Int=20)->PenEngine {
            var p=PenEngine(base:2.4)
            for i in 0..<count {
                let pt=CGPoint(x:CGFloat(i)*step.x,y:CGFloat(i)*step.y)
                p.add(PenSample(point:pt,time:Double(i)*0.008,pressure:pressure))
            }
            return p
        }
        let x=line(CGPoint(x:3,y:0),nil)
        let y=line(CGPoint(x:0,y:-3),nil)
        let fast=line(CGPoint(x:12,y:0),nil)
        let heavy=line(CGPoint(x:3,y:0),0.60)
        let light=line(CGPoint(x:3,y:0),0.05)
        guard x.knots.map({$0.width})==y.knots.map({$0.width}),
              fast.knots[19].width<x.knots[19].width,
              heavy.knots[19].width>light.knots[19].width else{throw PlannerError("Wrong pressure/speed response")}
        for sample in [x,y,fast,heavy,light] {
            let final=sample.vertices(final:true)
            guard sample.knots.allSatisfy({$0.width>=sample.base*0.45 && $0.width<=sample.base*1.15}),
                  let end=final.last,end.point==sample.last?.point,abs(end.width-0.6)<0.001,
                  final.count>=sample.knots.count,final[14].width==sample.knots[14].width,
                  outline(final).contains(end.point) else{throw PlannerError("Incorrect pen bounds or taper")}
        }
        for n in 1...3 {
            let dot=line(CGPoint(x:0.2,y:0.1),nil,n).vertices(final:true)
            guard dot.count==1,outline(dot).contains(dot[0].point) else {throw PlannerError("Missing solid dot")}
        }
    }
}
#endif
