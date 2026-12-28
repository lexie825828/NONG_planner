import XCTest

final class PenUITests: XCTestCase {
    @MainActor
    func testTouchUpAndNextStroke() throws {
        let app=XCUIApplication()
        app.launchEnvironment["NONG_SMOKE"]="draw"
        app.launch()
        let mode=app.buttons["pen-mode"]
        XCTAssertTrue(mode.waitForExistence(timeout:35))
        mode.tap()
        let title=app.textFields["pen-check"]
        let a=app.coordinate(withNormalizedOffset:CGVector(dx:0.23,dy:0.38))
        let b=app.coordinate(withNormalizedOffset:CGVector(dx:0.67,dy:0.39))
        let c=app.coordinate(withNormalizedOffset:CGVector(dx:0.27,dy:0.49))
        let d=app.coordinate(withNormalizedOffset:CGVector(dx:0.62,dy:0.56))
        a.press(forDuration:0.08,thenDragTo:b)
        c.press(forDuration:0.05,thenDragTo:d)
        let dot=app.coordinate(withNormalizedOffset:CGVector(dx:0.50,dy:0.64))
        dot.tap()
        func expect(_ count:Int) {
            let pred=NSPredicate(format:"label == %@", "ink-\(count)")
            let ok=XCTNSPredicateExpectation(predicate:pred,object:title)
            XCTAssertEqual(XCTWaiter.wait(for:[ok],timeout:6),.completed,"\(title.label)")
        }
        expect(3)
        app.buttons["撤销"].tap()
        expect(2)
        app.buttons["重做"].tap()
        expect(3)
        let shot=XCTAttachment(screenshot:app.screenshot())
        shot.name="two-drags-and-dot";shot.lifetime = .keepAlways
        add(shot)
        app.terminate()
    }
}

